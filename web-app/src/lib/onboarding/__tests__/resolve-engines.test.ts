import { afterEach, expect, it, vi } from 'vitest'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { resolveEngines } from '../resolve-engines'
import type { EngineOption } from '../engines'

const choice = {
  modelId: 'org/file',
  matchIds: ['org/file'],
  title: 'File',
  provider: 'llamacpp-upstream',
  source: 'download',
} as const
const llama: EngineOption = {
  id: 'llamacpp-upstream',
  description: 'gpu',
  install: 'v2/cuda',
}
const refresh = vi.fn(async () => {})

afterEach(() => {
  useEngineVersionsStore.setState(
    useEngineVersionsStore.getInitialState(),
    true
  )
  useModelProvider.setState(useModelProvider.getInitialState(), true)
  vi.clearAllMocks()
})

it('keeps only the recommended build per engine, with llama.cpp first', async () => {
  useModelProvider.setState({
    providers: [
      { provider: 'llamacpp-upstream' },
      { provider: 'llamacpp' },
    ] as never,
  })
  useEngineVersionsStore.setState({
    refresh,
    engines: {
      llamacpp: {
        latest: { version: 'v3', variant: 'cpu', download_bytes: 4096 },
      },
    } as never,
  })
  const file = { ...choice, matchIds: [choice.modelId] }
  expect(await resolveEngines(file, true, Promise.resolve(llama))).toEqual([
    llama,
  ])
  expect(refresh).not.toHaveBeenCalled()
  expect(await resolveEngines(file, false, Promise.resolve(llama))).toEqual([
    llama,
    expect.objectContaining({
      id: 'llamacpp',
      install: 'v3/cpu',
      downloadBytes: 4096,
    }),
  ])
})

it('does not substitute llama.cpp for a missing Prism build', async () => {
  useEngineVersionsStore.setState({ refresh, engines: {} })
  useModelProvider.setState({
    providers: [{ provider: 'atomic-prism' }] as never,
  })
  expect(
    await resolveEngines(
      {
        ...choice,
        matchIds: [choice.modelId],
        provider: 'atomic-prism',
        prismBuild: null,
      },
      false,
      Promise.resolve(llama)
    )
  ).toEqual([])
})
