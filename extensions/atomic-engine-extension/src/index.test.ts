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
