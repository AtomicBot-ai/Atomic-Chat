import { describe, expect, it, vi } from 'vitest'
import { streamChat } from '../../shared/streamChat'
import AtomicEngine from './index'
import { invoke } from '@tauri-apps/api/core'
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@janhq/core', () => ({ AIEngine: class {} }))

describe('Atomic Engine', () => {
  it('hides an unsupported host and uses the installed quant capabilities', async () => {
    const engine = Object.create(AtomicEngine.prototype) as AtomicEngine
    const model = {
      id: 'qwen',
      name: 'Qwen4',
      path: 'qwen.gguf',
      sizeBytes: 12,
      contextLength: 4096,
      capabilities: { vision: false, reasoning: true, tools: true },
    }
    vi.mocked(invoke).mockResolvedValue({ supported_host: false, models: [] })
    expect(await engine.refreshVisibility()).toBe(false)
    expect(engine.isHidden()).toBe(true)
    vi.mocked(invoke).mockResolvedValue({
      supported_host: true,
      models: [model],
    })
    expect(await engine.refreshVisibility()).toBe(true)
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
