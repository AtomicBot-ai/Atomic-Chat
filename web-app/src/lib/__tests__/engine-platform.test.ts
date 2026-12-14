import { renderHook } from '@testing-library/react'
import type { AIEngine } from '@janhq/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { localStorageKey } from '@/constants/localStorage'
import { useHubEngines } from '@/hooks/useHubEngines'
import { useModelProvider } from '@/hooks/useModelProvider'
import { ExtensionManager } from '@/lib/extension'
import { onboardingEngines } from '@/lib/onboarding/engines'
import * as platform from '@/lib/platform/engine'
import type { EngineVersions } from '@/services/engines/types'

const excluded = platform.isEngineExcluded
const atomic = {
  provider: 'atomic-engine',
  models: [{ id: 'local' }],
  settings: [],
} as unknown as ModelProvider
const upstream = { ...atomic, provider: 'llamacpp-upstream', models: [] }

it('excludes only Atomic Engine on Windows ARM64', () => {
  expect(excluded('atomic-engine', true, true)).toBe(true)
  expect(excluded('llamacpp-upstream', true, true)).toBe(false)
  expect(excluded('atomic-engine', true, false)).toBe(false)
  expect(excluded('atomic-engine', false, true)).toBe(false)
  expect(excluded('atomic-engine', false, false)).toBe(false)
})

describe('Windows ARM64 upgrades', () => {
  beforeEach(() => {
    vi.spyOn(platform, 'isEngineExcluded').mockImplementation((id) =>
      excluded(id, true, true)
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useModelProvider.setState(useModelProvider.getInitialState())
    localStorage.removeItem(localStorageKey.modelProvider)
  })

  it('discards a saved Atomic selection and rejects stale provider registrations', async () => {
    localStorage.setItem(
      localStorageKey.modelProvider,
      JSON.stringify({
        version: useModelProvider.persist.getOptions().version,
        state: {
          providers: [atomic, upstream],
          selectedProvider: atomic.provider,
          selectedModel: atomic.models[0],
        },
      })
    )
    await useModelProvider.persist.rehydrate()
    expect(useModelProvider.getState()).toMatchObject({
      providers: [upstream],
      selectedProvider: '',
      selectedModel: null,
    })
    useModelProvider.getState().setProviders([atomic])
    useModelProvider.getState().addProvider(atomic)
    expect(useModelProvider.getState().providers.map((p) => p.provider)).toEqual([
      upstream.provider,
    ])

    const manager = new ExtensionManager()
    manager.register('old-extension', atomic as unknown as AIEngine)
    manager.register('upstream', upstream as unknown as AIEngine)
    expect(manager.listExtensions()).toEqual([upstream])
    expect(manager.getEngine(atomic.provider)).toBeUndefined()
  })

  it('keeps llama.cpp available in the Hub and onboarding even with stale build data', () => {
    useModelProvider.setState({ providers: [atomic, upstream] })
    const { result } = renderHook(() => useHubEngines(['gguf']))
    expect(result.current.map((item) => item.id)).toEqual([upstream.provider])
    const options = onboardingEngines({
      choice: null,
      providers: [atomic.provider, upstream.provider],
      engines: {
        'atomic-engine': { active: { version: 'old' } } as EngineVersions,
      },
      gpu: null,
      appleSilicon: false,
      atomicSupported: true,
    })
    expect(options.map((item) => item.id)).toEqual([upstream.provider])
  })
})
