import { describe, expect, it, vi } from 'vitest'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import { useMCPServers } from '@/hooks/useMCPServers'
import { invoke } from '@tauri-apps/api/core'
import { servedSessionWindow } from '@/services/pi-agent/tauri'
import { agentChoices } from './agent-model'
import { piEffort } from './effort'
import {
  connectorEnabled,
  piModelAvailable,
  piSkillPrompt,
} from './integrations'

vi.mock('@tauri-apps/api/core', async (load) => ({
  ...(await load<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))

describe('pi uses the app configuration', () => {
  it('allows Nano in Agent only with tools on the atomic-engine model', () => {
    const provider = { provider: 'atomic-engine', active: true, models: [], settings: [] }
    const id = 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-IQ2_M'
    expect(piModelAvailable(provider, { id, capabilities: ['reasoning', 'tools'] })).toBe(true)
    expect(piModelAvailable(provider, { id, capabilities: ['reasoning'] })).toBe(false)
  })

  it('offers only the tool-capable Muse quant in Agent without reasoning fields', () => {
    const model = {
      id: 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS',
      capabilities: ['tools'],
      reasoning: { supportsThinking: false },
      contextLength: 32768,
    }
    const provider = {
      provider: 'atomic-engine', active: true, settings: [],
      models: [model, { id: 'AtomicChat/Muse-Glimmer-1_5-30B-GSQ-RCO-7460M-IQ2_XXS_XS' }],
    }
    expect(agentChoices([provider])).toEqual([{ provider, model, remote: false }])
    expect(piEffort(provider.provider, model)).toMatchObject({
      level: 'off', fields: {}, supportsThinking: false,
    })
    expect(piModelAvailable(provider, { ...model, capabilities: [] })).toBe(false)
  })

  it('accepts a Splash model with native tool calling and rejects one without tools', () => {
    const provider = { provider: 'splash', api_key: '' } as ModelProvider
    expect(piModelAvailable(provider, { capabilities: ['tools'] } as Model)).toBe(true)
    expect(piModelAvailable(provider, { capabilities: [] } as Model)).toBe(false)
  })
  it('accepts FastFlowLM models with tools even without an API key', () => {
    const provider = { provider: 'fastflowlm', api_key: '' } as ModelProvider
    expect(piModelAvailable(provider, { capabilities: ['tools'] } as Model)).toBe(true)
    expect(piModelAvailable(provider, { capabilities: ['reasoning'] } as Model)).toBe(false)
  })
  it('accepts a Strata model with native tool calling and rejects text-only sessions', () => {
    const provider = { provider: 'strata' } as ModelProvider
    expect(
      piModelAvailable(provider, { capabilities: ['tools'] } as Model)
    ).toBe(true)
    expect(
      piModelAvailable(provider, { capabilities: ['reasoning'] } as Model)
    ).toBe(false)
    expect(
      piModelAvailable(
        { provider: 'foundation-models' } as ModelProvider,
        { capabilities: ['tools'] } as Model
      )
    ).toBe(false)
  })
  it('excludes the bundled filesystem server while allowing enabled service connectors', () => {
    useMCPServers.setState({
      mcpServers: {
        filesystem: { active: true, command: 'local', args: [], env: {} },
        exa: { active: true, command: 'search', args: [], env: {} },
      },
    })
    expect(
      connectorEnabled('pi-test', 'filesystem', 'list_allowed_directories')
    ).toBe(false)
    expect(connectorEnabled('pi-test', 'exa', 'search')).toBe(true)
  })
  it('applies per-thread connector and individual tool settings, including during approval', () => {
    const id = 'pi-test'
    const store = useToolAvailable.getState()
    expect(connectorEnabled(id, 'records', 'lookup')).toBe(true)
    store.setToolsDisabledForThread(id, ['records::lookup'], true)
    expect(connectorEnabled(id, 'records', 'lookup')).toBe(false)
    expect(connectorEnabled(id, 'another-server', 'lookup')).toBe(true)
    useMCPServers.setState({
      mcpServers: {
        records: { active: false, command: 'local', args: [], env: {} },
      },
    })
    expect(connectorEnabled('other', 'records', 'lookup')).toBe(false)
  })
  it('reads the served window from the selected model and provider', async () => {
    const models = [
      { id: 'same', owned_by: 'llamacpp', context_length: 65536 },
      { id: 'same', owned_by: 'strata', context_length: 40960 },
      { id: 'flm-model', owned_by: 'fastflowlm', context_length: 32768 },
      { id: 'auto', owned_by: 'strata' },
    ]
    vi.mocked(invoke).mockResolvedValue(JSON.stringify({ data: models }))
    const base = 'http://127.0.0.1:1337/v1'
    await expect(servedSessionWindow(base, 'fixture', 'same', 'strata')).resolves.toBe(
      40960
    )
    expect(invoke).toHaveBeenCalledWith('get_local_http', {
      url: base + '/models',
      headers: { Authorization: 'Bearer fixture' },
      timeoutSecs: 5,
    })
    await expect(
      servedSessionWindow(base, undefined, 'flm-model', 'fastflowlm')
    ).resolves.toBe(32768)
    await expect(
      servedSessionWindow(base, undefined, 'same', 'fastflowlm')
    ).resolves.toBeUndefined()
    await expect(
      servedSessionWindow(base, undefined, 'auto', 'strata')
    ).resolves.toBeUndefined()
    await expect(
      servedSessionWindow(base, undefined, 'absent', 'strata')
    ).resolves.toBeUndefined()
  })
  it('moves an explicitly picked skill to the native pi command position', () => {
    expect(piSkillPrompt('Look up /records PI-42', 'records')).toBe(
      '/skill:records Look up PI-42'
    )
    expect(piSkillPrompt('/compact')).toBe('/compact')
  })
})
