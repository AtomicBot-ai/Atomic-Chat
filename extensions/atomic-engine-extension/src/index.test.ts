import { describe, expect, it, vi } from 'vitest'
import { streamChat } from '../../shared/streamChat'
import AtomicEngine from './index'
import { invoke } from '@tauri-apps/api/core'
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@janhq/core', () => ({ AIEngine: class {} }))

describe('Atomic Engine', () => {
  it.each([
    { target: null, active: null, visible: false },
    { target: 'linux-x86_64-cuda13', active: null, visible: true },
    {
      target: null,
      active: { backend_id: 'macos-arm64-metal' },
      visible: true,
    },
  ])(
    'uses the install catalog for host visibility %j',
    async ({ target, active, visible }) => {
      const engine = new AtomicEngine('', 'atomic-engine')
      vi.mocked(invoke).mockResolvedValue({
        host_backend_id: target,
        active,
        installed: [{ active: false }],
      })
      expect(await engine.refreshVisibility()).toBe(visible)
      expect(engine.isHidden()).toBe(!visible)
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/engine-builds/atomic-engine/catalog',
        body: {},
      })
    }
  )

  it('uses the installed quant capabilities', async () => {
    const engine = new AtomicEngine('', 'atomic-engine')
    const model = {
      id: 'qwen',
      name: 'Qwen4',
      path: 'qwen.gguf',
      sizeBytes: 12,
      contextLength: 4096,
      capabilities: { vision: false, reasoning: true, tools: true },
    }
    vi.mocked(invoke).mockResolvedValue({
      supported_host: true,
      models: [model],
    })
    expect(await engine.list()).toMatchObject([
      {
        id: 'qwen',
        providerId: 'atomic-engine',
        capabilities: ['tools', 'reasoning'],
      },
    ])
    expect(await engine.isToolSupported('qwen')).toBe(true)
    expect(await engine.getReasoningControls('qwen')).toEqual({
      supportsThinking: true,
    })
  })

  it('reads the exact Muse tool verdict and context independently of Nano', async () => {
    const engine = new AtomicEngine('', 'atomic-engine')
    const nano = { id: 'nano', runtime: 'nemochonk', contextLength: 1048576, capabilities: { tools: true, reasoning: true } }
    const muse = {
      id: 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS', runtime: 'muse-glimmer',
      contextLength: 32768, capabilities: { tools: true, reasoning: false },
    }
    vi.mocked(invoke).mockResolvedValue({ models: [nano, muse] })
    expect(await engine.list()).toMatchObject([
      { capabilities: ['tools', 'reasoning'] },
      { capabilities: ['tools'], contextLength: 32768 },
    ])
    expect(await engine.isToolSupported(nano.id)).toBe(true)
    expect(await engine.isToolSupported(muse.id)).toBe(true)
    expect(await engine.getMaxCtxTrain(muse.id)).toBe(32768)
    expect(await engine.getReasoningControls(muse.id)).toEqual({ supportsThinking: false })
    expect(await engine.isToolSupported('other')).toBe(false)
    for (const tools of [false, undefined, 'false']) {
      vi.mocked(invoke).mockResolvedValue({
        models: [
          { ...nano, capabilities: { tools, reasoning: true } },
          { ...muse, contextLength: 4096, capabilities: { tools, reasoning: false } },
        ],
      })
      expect(await engine.get(muse.id)).toMatchObject({ capabilities: [], contextLength: 4096 })
      expect(await engine.isToolSupported(muse.id)).toBe(false)
      expect(await engine.get(nano.id)).toMatchObject({ capabilities: ['reasoning'] })
      expect(await engine.isToolSupported(nano.id)).toBe(false)
    }
  })

  it('passes Muse tool_choice none and function parameters to the current session', async () => {
    const engine = new AtomicEngine('', 'atomic-engine')
    const model = 'AtomicChat/Muse-Glimmer-1_5-30B-GSQ-RCO-7460M-IQ2_XXS_XS'
    vi.mocked(invoke).mockResolvedValue({
      sessions: [{ provider: 'atomic-engine', model_id: model, port: 4321, api_key: 'fixture' }],
    })
    const post = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [] }) })
    vi.stubGlobal('fetch', post)
    try {
      const request = {
        model, messages: [{ role: 'user', content: 'Answer directly.' }],
        tools: [{ type: 'function', function: {
          name: 'lookup', parameters: { type: 'object', properties: {} },
        } }],
        tool_choice: 'none',
      } satisfies Parameters<typeof engine.chat>[0]
      await engine.chat(request)
      expect(post).toHaveBeenCalledWith('http://localhost:4321/v1/chat/completions',
        expect.objectContaining({ body: JSON.stringify(request) }))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('exposes mandatory native effort only for the Nano runtime', async () => {
    const engine = new AtomicEngine('', 'atomic-engine')
    const controls = (runtime: string, reasoning: boolean) => {
      vi.mocked(invoke).mockResolvedValueOnce({
        models: [{ id: 'local-id', runtime, capabilities: { reasoning } }],
      })
      return engine.getReasoningControls('local-id')
    }
    expect(await controls('nemochonk', true)).toEqual({
      supportsThinking: true,
      canDisable: false,
      effortKwarg: 'reasoning_effort',
      effortValues: ['low', 'high', 'max'],
    })
    expect(await controls('muse-glimmer', false)).toEqual({ supportsThinking: false })
    expect(await controls('maya-ds4', true)).toEqual({ supportsThinking: true })
  })

  it('preserves split tool and reasoning SSE chunks and a final line without a newline', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}\r\n\r\ndata: {"cho'
          )
        )
        controller.enqueue(
          encoder.encode('ices":[{"delta":{"tool_calls":[]}}]}')
        )
        controller.close()
      },
    })
    const frames = []
    for await (const frame of streamChat(new Response(body))) frames.push(frame)
    expect(frames).toEqual([
      { choices: [{ delta: { reasoning_content: 'think' } }] },
      { choices: [{ delta: { tool_calls: [] } }] },
    ])
  })
})
