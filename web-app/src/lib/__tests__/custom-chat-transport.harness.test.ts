import type { UIMessage } from '@ai-sdk/react'
import type { LanguageModel } from 'ai'
import { mockIPC } from '@tauri-apps/api/mocks'
import type { Channel } from '@tauri-apps/api/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { localStorageKey } from '@/constants/localStorage'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useAppState } from '@/hooks/useAppState'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useAssistant } from '@/hooks/useAssistant'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import { seedServiceHub } from '@/test/service-hub'
import {
  CustomChatTransport,
  LOCAL_ANSWER_CAP_TOKENS,
  mlxAnswerTokenCap,
  resolveTokenSpeed,
} from '../custom-chat-transport'
import { loadChatSkillDetails } from '../chat-skill-injection'
import { buildToolsRecord } from '../custom-chat-transport-helpers'
import { scheduleTool } from '../../../../src-tauri/src/core/pi_agent/extension/schedule'
import { bumpAgentSkillRevision } from '../agent-skill-revision'
import { ModelFactory } from '../model-factory'
import { getModelCapabilities } from '../models'
import { trackMcpActivation } from '../mcp-activation'
import { useChatExecStatus } from '@/hooks/useChatExecStatus'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { useThreads } from '@/hooks/useThreads'
import { getServiceHub } from '@/hooks/useServiceHub'
import type { SecureEnvironment } from '@/services/chat-exec/types'

// The skill-body loader is Tauri-only (IS_TAURI is false under vitest), so it
// is mocked at the boundary; the pure collect/render/compose helpers run real.
const contextMocks = vi.hoisted(() => ({
  growModelContext: vi.fn(),
  // The engine's training maximum; unknown unless a test says otherwise.
  getModelMaxCtxTrain: vi.fn(async () => undefined as number | undefined),
}))
vi.mock('../context-size', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context-size')>()
  return {
    ...actual,
    growModelContext: contextMocks.growModelContext,
    getModelMaxCtxTrain: contextMocks.getModelMaxCtxTrain,
  }
})

vi.mock('../chat-skill-injection', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../chat-skill-injection')>()
  return { ...actual, loadChatSkillDetails: vi.fn().mockResolvedValue([]) }
})

// Commands from chat are a desktop feature; on here so the transport offers
// them when a test seeds a status that supports them.
vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    ...actual,
    PlatformFeatures: { ...actual.PlatformFeatures, chatExec: true },
  }
})

// Readiness for a remote provider pings the backend over Tauri, which vitest
// has no bridge for. Local providers skip the call entirely.
vi.mock('@/utils/ensureRemoteProviderReady', () => ({
  ensureRemoteProviderReady: vi.fn().mockResolvedValue(undefined),
}))

type ModelStreamPart =
  | { type: 'stream-start'; warnings: [] }
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; delta: string }
  | { type: 'text-end'; id: string }
  | { type: 'tool-input-start'; id: string; toolName: string }
  | { type: 'tool-input-delta'; id: string; delta: string }
  | { type: 'tool-input-end'; id: string }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: string
    }
  | {
      type: 'finish'
      finishReason: 'stop' | 'tool-calls'
      usage: {
        inputTokens: number
        outputTokens: number
        totalTokens: number
      }
    }

const fakeStreamingModel = (parts: ModelStreamPart[]): LanguageModel =>
  ({
    specificationVersion: 'v2',
    provider: 'fixture',
    modelId: 'fixture-model',
    supportedUrls: {},
    doGenerate: vi.fn(),
    doStream: vi.fn(async () => ({
      stream: new ReadableStream({
        start(controller) {
          parts.forEach((part) => controller.enqueue(part))
          controller.close()
        },
      }),
    })),
  }) as unknown as LanguageModel

const userMessage: UIMessage = {
  id: 'user-1',
  role: 'user',
  parts: [{ type: 'text', text: 'hello' }],
}

async function readChunks(
  stream: ReadableStream<Record<string, unknown>>
): Promise<Array<Record<string, unknown>>> {
  const chunks: Array<Record<string, unknown>> = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

// Shared by every describe below: a seeded service hub plus a default MLX
// provider/model, so each test only has to state what it changes.
beforeEach(() => {
  useMCPServers.setState({ mcpServers: {} })
  seedServiceHub({
    rag: { getTools: vi.fn().mockResolvedValue([]) } as never,
  })
  useAppState.setState({
    tools: [],
    ragToolNames: new Set(),
    mcpToolNames: new Set(),
  })
  useToolAvailable.setState({
    disabledTools: {},
    defaultDisabledTools: [],
  })
  useModelProvider.setState({
    selectedProvider: 'mlx',
    selectedModel: {
      id: 'fixture-model',
      capabilities: [],
      settings: {},
    } as never,
    providers: [
      {
        provider: 'mlx',
        active: true,
        api_key: '',
        base_url: 'http://localhost',
        models: [],
        settings: [],
      },
    ] as never,
  })
})

describe('resolveTokenSpeed', () => {
  it('does not invent TPS for ChatGPT subscription usage', () => {
    expect(
      resolveTokenSpeed({
        providerId: 'chatgpt',
        providerReportedSpeed: 0,
        outputTokens: 1_116,
        durationSec: 3.837,
      })
    ).toBe(0)
  })

  it('keeps provider timings and the existing fallback for other providers', () => {
    expect(
      resolveTokenSpeed({
        providerId: 'mlx',
        providerReportedSpeed: 72.5,
        outputTokens: 500,
        durationSec: 10,
      })
    ).toBe(72.5)
    expect(
      resolveTokenSpeed({
        providerId: 'openai',
        providerReportedSpeed: 0,
        outputTokens: 540,
        durationSec: 10,
      })
    ).toBe(54)
  })
})

describe('CustomChatTransport production harness', () => {
  it('sends greedy Muse and Nano tools only while atomic-engine grants them on this thread', async () => {
    const provider = 'atomic-engine'
    const nano: Model = {
      id: 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-IQ2_M',
      capabilities: ['reasoning', 'tools'],
      reasoning: {
        supportsThinking: true,
        canDisable: false,
        effortKwarg: 'reasoning_effort',
        effortValues: ['low', 'high', 'max'],
      },
    }
    const muse: Model = {
      id: 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS',
      capabilities: ['tools'],
      reasoning: { supportsThinking: false },
    }
    const select = (model: Model) => useModelProvider.setState({
      selectedProvider: provider,
      selectedModel: model,
      providers: [{ provider, active: true, settings: [], models: [model] }],
    })
    select(nano)
    useGeneralSetting.setState({ disableReasoning: true, reasoningBudget: 'medium' })
    const parameters = {
      type: 'object', properties: { key: { type: 'string' } },
      required: ['key'], additionalProperties: false,
    }
    useAppState.setState({
      tools: [{
        name: 'lookup', server: 'fixture', description: 'Look up a record',
        inputSchema: parameters,
      }],
      mcpToolNames: new Set(['lookup']),
    })
    seedServiceHub({
      models: { startModel: vi.fn().mockResolvedValue(undefined) } as never,
      rag: { getTools: vi.fn().mockResolvedValue([]) } as never,
    })
    const requests = vi.fn()
    mockIPC((command, args) => {
      if (command === 'resolve_local_session') {
        expect(args).toMatchObject({ provider })
        return { port: 4321, api_key: 'fixture' }
      }
      if (command === 'stream_local_http') {
        const { body, onChunk } = args as {
          body: string
          onChunk: Channel<{ data: string; done: boolean }>
        }
        requests(JSON.parse(body))
        onChunk.onmessage({ data: 'data: [DONE]\n\n', done: true })
        return 200
      }
    })
    const transport = new CustomChatTransport()
    await transport.updateRagToolsAvailability(false, true, false)
    const send = async () => {
      await readChunks(await transport.sendMessages({
        chatId: 'nano-tools', messages: [userMessage], abortSignal: undefined,
        trigger: 'submit-message', messageId: undefined,
      }))
      return requests.mock.lastCall?.[0]
    }
    expect(await send()).toMatchObject({
      model: nano.id, temperature: 0, repeat_penalty: 1,
      chat_template_kwargs: { reasoning_effort: 'low' },
      tools: expect.arrayContaining([expect.objectContaining({
        type: 'function', function: expect.objectContaining({ name: 'lookup' }),
      })]),
      tool_choice: 'auto',
    })
    select(muse)
    const saved = useAssistant.getState()
    const setChoice = (tool_choice: string) => useAssistant.setState({
      assistants: [{
        ...saved.assistants[0],
        parameters: {
          tool_choice,
          tools: [{ type: 'function', function: { name: 'stale', strict: true } }],
        },
      }],
      pendingAssistant: undefined,
    })
    try {
      setChoice('required')
      const body = await send()
      expect(body).toMatchObject({
        model: muse.id, temperature: 0, repeat_penalty: 1, tool_choice: 'auto',
      })
      expect(body.tools).toContainEqual({
        type: 'function', function: { name: 'lookup', description: 'Look up a record', parameters },
      })
      expect(body.chat_template_kwargs).toBeUndefined()
      expect(body.reasoning_effort).toBeUndefined()
      setChoice('none')
      expect((await send()).tool_choice).toBe('none')
      for (const model of [
        { ...muse, capabilities: undefined },
        { ...nano, capabilities: ['reasoning'] },
      ]) {
        select(model)
        const denied = await send()
        expect(denied.model).toBe(model.id)
        expect(denied.tools).toBeUndefined()
        expect(denied.tool_choice).toBeUndefined()
        expect(transport.getTools()).toEqual({})
      }
      expect(requests).toHaveBeenCalledTimes(5)
    } finally {
      useAssistant.setState(saved)
    }
  })

  it('sends one WAV input_audio to the upstream llama.cpp chat endpoint', async () => {
    const modelId = 'Rumble-2-Flash-Q8_0'
    const provider = 'llamacpp-upstream'
    const model = { id: modelId, capabilities: ['audio_to_text'], settings: {} }
    useModelProvider.setState({
      selectedProvider: provider,
      selectedModel: model as Model,
      providers: [
        {
          provider,
          active: true,
          settings: [],
          models: [model],
        } as ModelProvider,
      ],
    })
    seedServiceHub({
      models: { startModel: vi.fn().mockResolvedValue(undefined) } as never,
      rag: { getTools: vi.fn().mockResolvedValue([]) } as never,
    })
    const requests = vi.fn()
    mockIPC((command, args) => {
      if (command === 'resolve_local_session')
        return { port: 4321, api_key: 'fixture' }
      if (command === 'stream_local_http') {
        const { url, body, onChunk } = args as {
          url: string
          body: string
          onChunk: Channel<{ data: string; done: boolean }>
        }
        requests(url, JSON.parse(body))
        onChunk.onmessage({ data: 'data: [DONE]\n\n', done: true })
        return 200
      }
    })
    // Mono PCM WAV, 16 kHz, with two distinct samples.
    const wav =
      'UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAABAAIA'
    const transport = new CustomChatTransport()
    await readChunks(
      await transport.sendMessages({
        chatId: 'rumble-audio',
        messages: [
          userMessage,
          {
            id: 'reply',
            role: 'assistant',
            parts: [{ type: 'text', text: 'Ready.' }],
          },
          {
            id: 'clip',
            role: 'user',
            parts: [
              { type: 'text', text: 'Transcribe.' },
              {
                type: 'file',
                mediaType: 'audio/wav',
                url: `data:audio/wav;base64,${wav}`,
              },
            ],
          },
        ],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })
    )

    expect(requests).toHaveBeenCalledTimes(1)
    const [url, body] = requests.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:4321/v1/chat/completions')
    expect(body.messages.at(-1)).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Transcribe.' },
        { type: 'input_audio', input_audio: { data: wav, format: 'wav' } },
      ],
    })
    expect(JSON.stringify(body.messages.slice(0, -1))).not.toContain(
      'input_audio'
    )
  })

  it('preserves delta order while stripping leaked MLX special tokens', async () => {
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel([
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Hello ' },
        { type: 'text-delta', id: 'text-1', delta: '<|eot_id|>' },
        { type: 'text-delta', id: 'text-1', delta: 'world' },
        { type: 'text-end', id: 'text-1' },
        {
          type: 'finish',
          finishReason: 'stop',
          usage: { inputTokens: 1, outputTokens: 3, totalTokens: 4 },
        },
      ])
    )
    const transport = new CustomChatTransport()

    const chunks = await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    expect(
      chunks
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta)
    ).toEqual(['Hello ', ' ', 'world'])
  })

  it.each([
    {
      input: '{"query":"alpha",}',
      finishReason: 'tool-calls' as const,
      offered: true,
    },
    {
      input: '{"query":"alpha"',
      finishReason: 'length' as const,
      offered: false,
    },
  ])(
    'only offers complete streamed tool input ($finishReason)',
    async ({ input, finishReason, offered }) => {
      useAppState.setState({
        tools: [
          {
            name: 'search',
            server: 'fixture',
            description: 'Search',
            inputSchema: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query'],
            },
          },
        ],
        mcpToolNames: new Set(['search']),
      })
      useModelProvider.setState((state) => ({
        selectedModel: {
          ...state.selectedModel!,
          capabilities: ['tools'],
        },
      }))
      vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
        fakeStreamingModel([
          { type: 'stream-start', warnings: [] },
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'search',
            input,
          },
          {
            type: 'finish',
            finishReason,
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          },
        ])
      )
      const transport = new CustomChatTransport()

      const chunks = await readChunks(
        (await transport.sendMessages({
          chatId: 'chat-1',
          messages: [userMessage],
          abortSignal: undefined,
          trigger: 'submit-message',
          messageId: undefined,
        })) as ReadableStream<Record<string, unknown>>
      )

      if (!offered) {
        expect(
          chunks.some((chunk) => chunk.type === 'tool-input-available')
        ).toBe(false)
        return
      }
      expect(chunks).toContainEqual(
        expect.objectContaining({
          type: 'tool-input-available',
          toolCallId: 'call-1',
          toolName: 'search',
          input: { query: 'alpha' },
        })
      )
    }
  )
})

/**
 * Skills on the chat pipeline ride the system prompt: `sendMessages` reads
 * `agent_skill_name` off user-message metadata, loads bodies, and appends the
 * rendered block to the system message. Driven through the real transport so
 * the wiring into `streamText` is what gets pinned.
 */
describe('CustomChatTransport skill injection', () => {
  const idleStream: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: 'ok' },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  it('loads the built-in schedule skill just for the current scheduling request', async () => {
    useModelProvider.setState((state) => ({
      selectedModel: { ...state.selectedModel!, capabilities: ['tools'] },
    }))
    const model = fakeStreamingModel(idleStream)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('be brief', 'thread-7')
    vi.spyOn(transport, 'refreshTools').mockResolvedValue()
    Object.assign(
      transport.getTools(),
      buildToolsRecord([], [scheduleTool], [])
    )
    vi.mocked(loadChatSkillDetails)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          name: 'schedule-task',
          reserved: true,
          compatible: true,
          body: 'Schedule fixture',
        } as never,
      ])
    const messages: UIMessage[] = []
    for (const text of [
      'По пятницам присылай сводку в 9 утра',
      'Отредактируй статью',
    ]) {
      messages.push({
        id: String(messages.length),
        role: 'user',
        parts: [{ type: 'text', text }],
      })
      await readChunks(
        (await transport.sendMessages({
          chatId: 'thread-7',
          messages: [...messages],
          trigger: 'submit-message',
          abortSignal: undefined,
          messageId: undefined,
        })) as ReadableStream<Record<string, unknown>>
      )
    }
    const { doStream } = model as unknown as {
      doStream: ReturnType<typeof vi.fn>
    }
    expect(loadChatSkillDetails).toHaveBeenCalledWith(
      ['schedule-task'],
      expect.any(Map)
    )
    expect(JSON.stringify(doStream.mock.calls[0][0].prompt)).toContain(
      'Schedule fixture'
    )
    expect(JSON.stringify(doStream.mock.calls[1][0].prompt)).not.toContain(
      'Schedule fixture'
    )
  })

  it('appends invoked-skill bodies to the system prompt', async () => {
    vi.mocked(loadChatSkillDetails).mockResolvedValueOnce([
      {
        name: 'style-guide',
        version: '1.0.0',
        body: 'Always answer in haiku.',
      } as never,
    ])
    const model = fakeStreamingModel(idleStream)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('be brief', 'thread-7')

    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [
          {
            ...userMessage,
            metadata: { agent_skill_name: 'style-guide' },
          } as UIMessage,
        ],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    expect(loadChatSkillDetails).toHaveBeenCalledWith(
      ['style-guide'],
      expect.any(Map)
    )
    const doStream = (
      model as unknown as { doStream: ReturnType<typeof vi.fn> }
    ).doStream
    const prompt = doStream.mock.calls[0][0].prompt as Array<{
      role: string
      content: unknown
    }>
    const system = prompt.find((message) => message.role === 'system')
    expect(system?.content).toContain('be brief')
    expect(system?.content).toContain('## Invoked skills')
    expect(system?.content).toContain('# skill: style-guide (v1.0.0)')
    expect(system?.content).toContain('Always answer in haiku.')
  })

  it('sends the base system prompt untouched when no skill was invoked', async () => {
    const model = fakeStreamingModel(idleStream)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('be brief', 'thread-7')

    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    const doStream = (
      model as unknown as { doStream: ReturnType<typeof vi.fn> }
    ).doStream
    const prompt = doStream.mock.calls[0][0].prompt as Array<{
      role: string
      content: unknown
    }>
    const system = prompt.find((message) => message.role === 'system')
    expect(system?.content).toBe('be brief')
  })

  it('tells the model to search attached documents when retrieve is offered', async () => {
    seedServiceHub({
      rag: {
        getTools: vi.fn().mockResolvedValue([
          {
            name: 'retrieve',
            server: 'rag-internal',
            description: 'Retrieve passages',
            inputSchema: { type: 'object', properties: {} },
          },
        ]),
      } as never,
    })
    useModelProvider.setState((state) => ({
      selectedModel: { ...state.selectedModel!, capabilities: ['tools'] },
    }))
    const model = fakeStreamingModel(idleStream)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('be brief', 'thread-7')
    await transport.updateRagToolsAvailability(true, true, true)

    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    const doStream = (
      model as unknown as { doStream: ReturnType<typeof vi.fn> }
    ).doStream
    const request = doStream.mock.calls[0][0] as {
      prompt: Array<{ role: string; content: unknown }>
      tools?: Array<{ name: string }>
    }
    expect(request.tools?.map((tool) => tool.name)).toContain('retrieve')
    // Folded into the first user turn for local providers, so look anywhere.
    const text = JSON.stringify(request.prompt)
    expect(text).toContain('be brief')
    expect(text).toContain('search them with the `retrieve` tool')
  })

  // The transport lives for the session, so a memoized SKILL.md body used to
  // outlive every edit the user made on the Skills page: they changed the
  // instructions, sent another message in the same thread, and the model kept
  // following the old ones until an app restart.
  it('drops memoized skill bodies when a skill is edited', async () => {
    // `mock.calls` accumulates across this file — no clearAllMocks in the
    // shared beforeEach — so index from a clean slate.
    vi.mocked(loadChatSkillDetails).mockClear()
    const model = fakeStreamingModel(idleStream)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('be brief', 'thread-7')
    const invoked = {
      ...userMessage,
      metadata: { agent_skill_name: 'style-guide' },
    } as UIMessage

    const send = async () =>
      readChunks(
        (await transport.sendMessages({
          chatId: 'chat-1',
          messages: [invoked],
          abortSignal: undefined,
          trigger: 'submit-message',
          messageId: undefined,
        })) as ReadableStream<Record<string, unknown>>
      )

    await send()
    // Stand in for the real loader having memoized a body.
    const firstCache = vi.mocked(loadChatSkillDetails).mock.calls[0][1] as Map<
      string,
      unknown
    >
    firstCache.set('style-guide', { name: 'style-guide', body: 'stale' })

    await send()
    expect(
      (vi.mocked(loadChatSkillDetails).mock.calls[1][1] as Map<string, unknown>)
        .size
    ).toBe(1)

    bumpAgentSkillRevision()
    await send()
    expect(
      (vi.mocked(loadChatSkillDetails).mock.calls[2][1] as Map<string, unknown>)
        .size
    ).toBe(0)
  })
})

/**
 * The reasoning override is assembled in `sendMessages` and handed to
 * `ModelFactory.createModel` as its fourth argument. These drive the real
 * transport and read that argument back, so the per-provider knob mapping is
 * pinned at the boundary where a mistake would reach a model server.
 */
describe('CustomChatTransport reasoning override', () => {
  const idleStream: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: 'ok' },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  async function captureReasoningOverride(options: {
    provider: string
    modelId?: string
    reasoning?: Record<string, unknown>
    disableReasoning: boolean
    reasoningBudget: string
  }): Promise<Record<string, unknown> | undefined> {
    useGeneralSetting.setState({
      disableReasoning: options.disableReasoning,
      reasoningBudget: options.reasoningBudget,
    } as never)
    useModelProvider.setState({
      selectedProvider: options.provider,
      selectedModel: {
        id: options.modelId ?? 'fixture-model',
        capabilities: [],
        settings: {},
        reasoning: options.reasoning,
      } as never,
      providers: [
        {
          provider: options.provider,
          active: true,
          api_key: '',
          base_url: 'http://localhost',
          models: [],
          settings: [],
        },
      ] as never,
    })

    const createModel = vi
      .spyOn(ModelFactory, 'createModel')
      .mockResolvedValue(fakeStreamingModel(idleStream))

    await readChunks(
      (await new CustomChatTransport().sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    return createModel.mock.calls[0]?.[3] as Record<string, unknown> | undefined
  }

  it.each([
    [true, 'medium', 'low'],
    [false, 'off', 'low'],
    [false, 'high', 'high'],
    [false, 'max', 'max'],
  ] as const)('sends greedy Nano chat with native effort (disabled=%s, budget=%s)', async (disabled, budget, effort) => {
    const override = await captureReasoningOverride({
      provider: 'atomic-engine',
      modelId: 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-IQ2_M',
      reasoning: {
        supportsThinking: true,
        canDisable: false,
        effortKwarg: 'reasoning_effort',
        effortValues: ['low', 'high', 'max'],
      },
      disableReasoning: disabled,
      reasoningBudget: budget,
    })
    expect(vi.mocked(ModelFactory.createModel).mock.lastCall?.[2]?.temperature).toBe(0)
    expect(override).toEqual({ chat_template_kwargs: { reasoning_effort: effort } })
  })

  it('lets Nano default to low when the controls probe is unavailable', async () => {
    expect(await captureReasoningOverride({
      provider: 'atomic-engine',
      modelId: 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-Q4_K_M',
      disableReasoning: true,
      reasoningBudget: 'medium',
    })).toBeUndefined()
  })

  it('sends greedy Muse chat without changing the global reasoning preference', async () => {
    await captureReasoningOverride({
      provider: 'atomic-engine',
      modelId: 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS',
      reasoning: { supportsThinking: false },
      disableReasoning: true,
      reasoningBudget: 'medium',
    })
    expect(vi.mocked(ModelFactory.createModel).mock.lastCall?.[2]?.temperature).toBe(0)
    expect(useGeneralSetting.getState().disableReasoning).toBe(true)
  })

  it('sends a top-level reasoning_effort to mlx when the template declares an off value', async () => {
    const override = await captureReasoningOverride({
      provider: 'mlx',
      reasoning: { supportsThinking: true, offValue: 'none' },
      disableReasoning: true,
      reasoningBudget: 'medium',
    })

    expect(override?.chat_template_kwargs).toEqual({
      enable_thinking: false,
      reasoning_effort: 'none',
    })
    // mlx-vlm only forwards the top-level field to the template.
    expect(override?.reasoning_effort).toBe('none')
  })

  it('keeps the off value inside chat_template_kwargs for llama.cpp', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp',
      reasoning: { supportsThinking: true, offValue: 'none' },
      disableReasoning: true,
      reasoningBudget: 'medium',
    })

    expect(override?.chat_template_kwargs).toEqual({
      enable_thinking: false,
      reasoning_effort: 'none',
    })
    // llama.cpp ignores the OpenAI-style top-level field.
    expect(override?.reasoning_effort).toBeUndefined()
  })

  it('omits reasoning_effort when the template declares no off value', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp-upstream',
      reasoning: { supportsThinking: true },
      disableReasoning: false,
      reasoningBudget: 'off',
    })

    expect(override?.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(override?.reasoning_effort).toBeUndefined()
  })

  it('maps an active budget level onto the backend token sampler', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp',
      reasoning: { supportsThinking: true },
      disableReasoning: false,
      reasoningBudget: 'high',
    })

    expect(override?.reasoning_budget_tokens).toBe(4096)
  })

  it('maps an active budget level onto a declared native effort value', async () => {
    const override = await captureReasoningOverride({
      provider: 'mlx',
      reasoning: {
        supportsThinking: true,
        effortKwarg: 'reasoning_effort',
        effortValues: ['low', 'high'],
      },
      disableReasoning: false,
      reasoningBudget: 'high',
    })

    expect(override?.reasoning_effort).toBe('high')
  })

  it('sends a declared Codex subscription effort even when global reasoning was off', async () => {
    const override = await captureReasoningOverride({
      provider: 'chatgpt',
      reasoning: {
        supportsThinking: true,
        effortKwarg: 'reasoning_effort',
        effortValues: ['low', 'medium', 'high', 'xhigh'],
      },
      disableReasoning: true,
      reasoningBudget: 'high',
    })

    expect(override).toEqual({ reasoning_effort: 'low' })
  })

  it.each(['llamacpp', 'llamacpp-upstream'])(
    'closes an unconditional thinking block with a zero budget on %s',
    async (provider) => {
      const options = {
        provider,
        reasoning: { supportsThinking: true, canDisable: false },
        reasoningBudget: 'low' as const,
      }
      expect(
        await captureReasoningOverride({ ...options, disableReasoning: true })
      ).toEqual({ reasoning_budget_tokens: 0, reasoning_budget_message: '' })
      expect(
        await captureReasoningOverride({ ...options, disableReasoning: false })
      ).toEqual({ reasoning_budget_tokens: 256 })
    }
  )

  it('passes no override at all when the model has no thinking phase', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'medium',
    })

    expect(override).toBeUndefined()
  })

  // ATO-527: a remote llama.cpp server was told `enable_thinking: false` on
  // every request and never told otherwise, so its traces never appeared.
  it('switches thinking on for a self-hosted provider, at the chosen level', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp-server',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'medium',
    })

    expect(override?.chat_template_kwargs).toEqual({
      enable_thinking: true,
      reasoning_effort: 'medium',
    })
  })

  it('caps a level above high for a user-added provider', async () => {
    const override = await captureReasoningOverride({
      provider: 'my-own-gateway',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'max',
    })

    // Templates in the wild declare low|medium|high and raise on anything else.
    expect(override?.chat_template_kwargs).toEqual({
      enable_thinking: true,
      reasoning_effort: 'high',
    })
  })

  it('still switches thinking off for a self-hosted provider', async () => {
    const override = await captureReasoningOverride({
      provider: 'llamacpp-server',
      reasoning: undefined,
      disableReasoning: true,
      reasoningBudget: 'medium',
    })

    expect(override?.chat_template_kwargs).toEqual({ enable_thinking: false })
  })

  it('sends the selected effort to a cloud provider without model metadata', async () => {
    const openai = await captureReasoningOverride({
      provider: 'openai',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'high',
    })

    expect(openai).toEqual({ reasoning_effort: 'high' })
  })

  it('sends no effort for an explicitly unsupported subscription model', async () => {
    const override = await captureReasoningOverride({
      provider: 'chatgpt',
      reasoning: { supportsThinking: false },
      disableReasoning: true,
      reasoningBudget: 'medium',
    })

    expect(override).toBeUndefined()
  })

  it('uses the Anthropic thinking budget for cloud effort', async () => {
    const override = await captureReasoningOverride({
      provider: 'anthropic',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'high',
    })

    expect(override).toEqual({
      thinking: { type: 'enabled', budget_tokens: 8192 },
    })
  })

  it('uses the OpenRouter reasoning envelope', async () => {
    const override = await captureReasoningOverride({
      provider: 'openrouter',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'max',
    })

    expect(override).toEqual({ reasoning: { effort: 'xhigh' } })
  })

  // Gemini 400s on `reasoning_effort` sent with a `thinking_config`, and on
  // any effort above `high`.
  it('sends Gemini a single reasoning_effort it accepts', async () => {
    const on = await captureReasoningOverride({
      provider: 'gemini',
      modelId: 'gemini-3.1-pro-preview',
      reasoning: undefined,
      disableReasoning: false,
      reasoningBudget: 'max',
    })
    expect(on).toEqual({ reasoning_effort: 'high' })
  })

  it.each([
    ['gemini-2.5-flash', 'none'],
    ['gemini-2.5-flash-lite', 'none'],
    ['gemini-2.5-pro', 'minimal'],
    ['gemini-3-flash-preview', 'minimal'],
  ])('switches %s down to %s when reasoning is off', async (modelId, effort) => {
    const off = await captureReasoningOverride({
      provider: 'gemini',
      modelId,
      reasoning: undefined,
      disableReasoning: true,
      reasoningBudget: 'medium',
    })
    expect(off).toEqual({ reasoning_effort: effort })
  })
})

/**
 * Small mutators the chat route drives between turns. They are plain state
 * setters, but a regression here silently changes what the next request sends.
 */
describe('CustomChatTransport per-turn state', () => {
  it('reports the thread it is bound to', () => {
    expect(new CustomChatTransport(undefined, 'thread-7').getThreadId()).toBe(
      'thread-7'
    )
    expect(new CustomChatTransport().getThreadId()).toBeUndefined()
  })

  it('starts with no tools until availability is resolved', async () => {
    const transport = new CustomChatTransport()
    expect(transport.getTools()).toEqual({})

    await transport.updateRagToolsAvailability(false, false, false)
    expect(transport.getTools()).toEqual({})
  })

  it('continues a partial atomic-engine answer with a request-only user turn', async () => {
    useModelProvider.setState({
      selectedProvider: 'atomic-engine',
      selectedModel: {
        id: 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS',
        capabilities: [],
        settings: {},
      } as never,
      providers: [{ ...useModelProvider.getState().providers[0], provider: 'atomic-engine' }] as never,
    })
    const model = fakeStreamingModel([
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 'text-1' },
      { type: 'text-delta', id: 'text-1', delta: 'second' },
      { type: 'text-end', id: 'text-1' },
      {
        type: 'finish',
        finishReason: 'stop',
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      },
    ])
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport()
    transport.setContinueFromContent('first ')
    const messages = [userMessage]
    const chunks = await readChunks(await transport.sendMessages({
      chatId: 'chat-1',
      messages,
      abortSignal: undefined,
      trigger: 'regenerate-message',
      messageId: undefined,
    }) as ReadableStream<Record<string, unknown>>)
    const { doStream } = model as unknown as { doStream: ReturnType<typeof vi.fn> }
    expect(doStream.mock.calls[0][0].prompt.slice(-2)).toMatchObject([
      { role: 'assistant', content: [{ text: 'first ' }] },
      { role: 'user', content: [{ text: expect.stringContaining('Continue') }] },
    ])
    expect(messages).toEqual([userMessage])
    expect(chunks.filter((c) => c.type === 'text-delta').map((c) => c.delta).join('')).toBe('first second')
  })

  it('prefills the next request with the content to continue from', async () => {
    useGeneralSetting.setState({
      disableReasoning: false,
      reasoningBudget: 'medium',
    } as never)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel([
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: ' and then some' },
        { type: 'text-end', id: 'text-1' },
        {
          type: 'finish',
          finishReason: 'stop',
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        },
      ])
    )
    const transport = new CustomChatTransport()
    transport.setContinueFromContent('A partial answer')

    const chunks = await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    // The prefill is replayed into the stream so the UI keeps the full answer.
    expect(
      chunks
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta)
        .join('')
    ).toContain('A partial answer')
  })

  it('reports token usage to the registered callback', async () => {
    useGeneralSetting.setState({
      disableReasoning: false,
      reasoningBudget: 'medium',
    } as never)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel([
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'ok' },
        { type: 'text-end', id: 'text-1' },
        {
          type: 'finish',
          finishReason: 'stop',
          usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 },
        },
      ])
    )
    const transport = new CustomChatTransport()
    const onTokenUsage = vi.fn()
    transport.setOnTokenUsage(onTokenUsage)
    transport.updateSystemMessage('be brief')

    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

    expect(onTokenUsage).toHaveBeenCalledOnce()
    expect(onTokenUsage.mock.calls[0][0]).toEqual(
      expect.objectContaining({ inputTokens: 11, outputTokens: 7 })
    )
  })
})

/**
 * Pre-flight context sizing: before `streamText`, local providers estimate
 * the prompt and grow the context window once when it would not fit —
 * instead of sending, failing with "exceeds the available context size",
 * reloading and regenerating.
 */
describe('CustomChatTransport pre-flight context sizing', () => {
  const idleStream: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: 'ok' },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  const send = async (transport: CustomChatTransport) =>
    readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

  const selectCtx = (ctxLen: number, autoIncrease = true) =>
    useModelProvider.setState((state) => ({
      selectedModel: {
        ...state.selectedModel!,
        settings: {
          ctx_len: { controller_props: { value: ctxLen } },
          auto_increase_ctx_len: { controller_props: { value: autoIncrease } },
        },
      },
    }))

  beforeEach(() => {
    contextMocks.growModelContext.mockReset()
  })

  it('grows the window once and re-creates the model when the prompt would not fit', async () => {
    // 'hello' + the 1024-token output reserve cannot fit a 512-token window.
    selectCtx(512)
    contextMocks.growModelContext.mockResolvedValue({
      ok: true,
      from: 512,
      to: 8192,
    })
    const createModel = vi
      .spyOn(ModelFactory, 'createModel')
      .mockResolvedValue(fakeStreamingModel(idleStream))
    const transport = new CustomChatTransport()

    const chunks = await send(transport)

    expect(contextMocks.growModelContext).toHaveBeenCalledTimes(1)
    expect(contextMocks.growModelContext).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'mlx',
        modelId: 'fixture-model',
        minCtxLen: expect.any(Number),
      })
    )
    const { minCtxLen } = contextMocks.growModelContext.mock.calls[0][0]
    expect(minCtxLen).toBeGreaterThan(1024)
    // Once before the pre-flight, once against the reloaded session.
    expect(createModel).toHaveBeenCalledTimes(2)
    expect(chunks.some((chunk) => chunk.type === 'text-delta')).toBe(true)
    expect(transport.lastPromptSize).toEqual(
      expect.objectContaining({ ctxLen: 8192, measured: false })
    )
  })

  it('does nothing when the prompt fits', async () => {
    selectCtx(65536)
    const createModel = vi
      .spyOn(ModelFactory, 'createModel')
      .mockResolvedValue(fakeStreamingModel(idleStream))

    const transport = new CustomChatTransport()
    const chunks = await send(transport)

    expect(contextMocks.growModelContext).not.toHaveBeenCalled()
    expect(createModel).toHaveBeenCalledTimes(1)
    // The answer streams and the measured window is the one already loaded.
    expect(
      chunks
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta)
    ).toEqual(['ok'])
    expect(transport.lastPromptSize).toEqual(
      expect.objectContaining({ ctxLen: 65536, measured: false })
    )
  })

  it('respects a disabled auto_increase_ctx_len', async () => {
    selectCtx(512, false)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel(idleStream)
    )

    const chunks = await send(new CustomChatTransport())

    expect(contextMocks.growModelContext).not.toHaveBeenCalled()
    // The oversized prompt is still sent as-is instead of being refused.
    expect(
      chunks
        .filter((chunk) => chunk.type === 'text-delta')
        .map((chunk) => chunk.delta)
    ).toEqual(['ok'])
  })

  it('refuses to send into a window that is already at the model maximum', async () => {
    selectCtx(512)
    contextMocks.growModelContext.mockResolvedValue({
      ok: false,
      reason: 'at_max',
      from: 512,
      max: 512,
    })
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel(idleStream)
    )

    await expect(send(new CustomChatTransport())).rejects.toThrow(
      /exceeds the available context size/
    )
  })

  it.each([
    ['insufficient_memory', /would not fit the free memory/],
    ['reload_failed', /did not load with a 32768-token context/],
  ] as const)(
    'refuses as a context overflow when the fit floor cannot grow (%s)',
    async (reason, detail) => {
      selectCtx(512)
      contextMocks.growModelContext.mockResolvedValue({
        ok: false,
        reason,
        from: 512,
        to: 32768,
      })
      vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
        fakeStreamingModel(idleStream)
      )

      const failure = send(new CustomChatTransport())
      // Still read as a context overflow, so the card offers to shorten.
      await expect(failure).rejects.toThrow(
        /exceeds the available context size/
      )
      await expect(failure).rejects.toThrow(detail)
    }
  )
})

/**
 * What the thread shows while the pre-flight grows the window: "Adding
 * context" with both sizes through the reload, gone at the answer's first
 * token; and no growth at all for a model whose window is not the app's.
 */
describe('CustomChatTransport context activity', () => {
  const answer: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: 'ok' },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  const send = async (transport: CustomChatTransport) =>
    readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )

  const selectCtx = (ctxLen: number) =>
    useModelProvider.setState((state) => ({
      selectedModel: {
        ...state.selectedModel!,
        settings: {
          ctx_len: { controller_props: { value: ctxLen } },
          auto_increase_ctx_len: { controller_props: { value: true } },
        },
      },
    }))

  beforeEach(() => {
    contextMocks.growModelContext.mockReset()
    useAppState.setState({
      contextActivity: { phase: null },
      promptProgress: undefined,
    })
  })

  it('shows the growth with both sizes through the reload and ends it at the first token', async () => {
    selectCtx(512)
    contextMocks.growModelContext.mockImplementation(async () => {
      // Under way before the window is known.
      expect(useAppState.getState().contextActivity).toMatchObject({
        phase: 'expanding',
        from: 512,
        threadId: 'thread-ctx',
      })
      return { ok: true, from: 512, to: 8192 }
    })
    const duringReload: unknown[] = []
    vi.spyOn(ModelFactory, 'createModel').mockImplementation(async () => {
      duringReload.push(useAppState.getState().contextActivity)
      return fakeStreamingModel(answer)
    })

    const chunks = await send(new CustomChatTransport(undefined, 'thread-ctx'))

    // The second model is the reload with the grown window.
    expect(duringReload[1]).toEqual({
      phase: 'expanding',
      from: 512,
      to: 8192,
      threadId: 'thread-ctx',
    })
    expect(chunks.some((chunk) => chunk.type === 'text-delta')).toBe(true)
    expect(useAppState.getState().contextActivity.phase).toBeNull()
  })

  it('ends the growth at once when the window cannot grow', async () => {
    selectCtx(512)
    contextMocks.growModelContext.mockResolvedValue({
      ok: false,
      reason: 'at_max',
      from: 512,
      max: 512,
    })
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
      fakeStreamingModel(answer)
    )

    await expect(
      send(new CustomChatTransport(undefined, 'thread-ctx'))
    ).rejects.toThrow(/exceeds the available context size/)
    expect(useAppState.getState().contextActivity.phase).toBeNull()
  })

  it.each([['openai'], ['vllm'], ['foundry-local']])(
    'never grows the window of a %s model',
    async (providerName) => {
      useModelProvider.setState((state) => ({
        selectedProvider: providerName,
        providers: [
          {
            provider: providerName,
            active: true,
            api_key: 'key',
            base_url: 'http://localhost',
            models: [],
            settings: [],
          },
        ] as never,
        selectedModel: {
          ...state.selectedModel!,
          settings: {
            ctx_len: { controller_props: { value: 512 } },
            auto_increase_ctx_len: { controller_props: { value: true } },
          },
        },
      }))
      vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(
        fakeStreamingModel(answer)
      )

      const chunks = await send(
        new CustomChatTransport(undefined, 'thread-ctx')
      )

      expect(contextMocks.growModelContext).not.toHaveBeenCalled()
      expect(useAppState.getState().contextActivity.phase).toBeNull()
      expect(chunks.some((chunk) => chunk.type === 'text-delta')).toBe(true)
    }
  )

  it('keeps an overflow marked only by its OpenAI code readable as one, and ends the reading', async () => {
    useAppState.setState({
      promptProgress: { total: 100, processed: 50, cache: 0, time_ms: 1 },
    })
    const overflow = Object.assign(new Error('Bad Request'), {
      data: {
        error: { message: 'Bad Request', code: 'context_length_exceeded' },
      },
    })
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue({
      specificationVersion: 'v2',
      provider: 'fixture',
      modelId: 'fixture-model',
      supportedUrls: {},
      doGenerate: vi.fn(),
      doStream: vi.fn(async () => {
        throw overflow
      }),
    } as unknown as LanguageModel)

    const chunks = await send(new CustomChatTransport(undefined, 'thread-ctx'))

    const errorChunk = chunks.find((chunk) => chunk.type === 'error')
    expect(errorChunk?.errorText).toBe('Bad Request [context_length_exceeded]')
    expect(useAppState.getState().promptProgress).toBeUndefined()
  })
})

/**
 * mlx-server stops an answer at 2048 tokens unless the request names a
 * `max_tokens` (#384); llama.cpp loads run to 16384 or the end of the window.
 */
describe('mlxAnswerTokenCap', () => {
  it('gives the room the window has after the prompt, within the pre-flight share', () => {
    // floor(16384 * 0.9) = 14745.
    expect(mlxAnswerTokenCap({ windowTokens: 16384, promptTokens: 745 })).toBe(
      14000
    )
  })

  it('never goes past the llama.cpp answer cap', () => {
    expect(mlxAnswerTokenCap({ windowTokens: 131072, promptTokens: 500 })).toBe(
      LOCAL_ANSWER_CAP_TOKENS
    )
  })

  it("leaves mlx-server's default when the room is no larger or the window is unknown", () => {
    expect(
      mlxAnswerTokenCap({ windowTokens: 16384, promptTokens: 12697 })
    ).toBeUndefined()
    expect(
      mlxAnswerTokenCap({ windowTokens: 2048, promptTokens: 100 })
    ).toBeUndefined()
    expect(
      mlxAnswerTokenCap({ windowTokens: undefined, promptTokens: 100 })
    ).toBeUndefined()
  })
})

describe('CustomChatTransport answer length for MLX', () => {
  const answer: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: 'ok' },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  /** The `maxOutputTokens` the request went out with. */
  const sentMaxOutputTokens = async (messages: UIMessage[] = [userMessage]) => {
    const model = fakeStreamingModel(answer)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    await readChunks(
      (await new CustomChatTransport().sendMessages({
        chatId: 'chat-1',
        messages,
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )
    const doStream = (
      model as unknown as { doStream: ReturnType<typeof vi.fn> }
    ).doStream
    return (doStream.mock.calls[0][0] as { maxOutputTokens?: number })
      .maxOutputTokens
  }

  const select = (provider: string, ctxLen?: number) =>
    useModelProvider.setState((state) => ({
      selectedProvider: provider,
      selectedModel: {
        ...state.selectedModel!,
        settings:
          ctxLen === undefined
            ? {}
            : { ctx_len: { controller_props: { value: ctxLen } } },
      },
      providers: [
        {
          provider,
          active: true,
          api_key: '',
          base_url: 'http://localhost',
          models: [],
          settings: [],
        },
      ] as never,
    }))

  const assistantsBefore = useAssistant.getState()

  beforeEach(() => {
    contextMocks.growModelContext.mockReset()
    contextMocks.getModelMaxCtxTrain.mockReset()
    contextMocks.getModelMaxCtxTrain.mockResolvedValue(undefined)
  })

  afterEach(() => {
    useAssistant.setState({
      assistants: assistantsBefore.assistants,
      defaultAssistantId: assistantsBefore.defaultAssistantId,
      pendingAssistant: assistantsBefore.pendingAssistant,
    })
  })

  it('asks for the room the window has instead of the server default', async () => {
    select('mlx', 16384)
    const cap = await sentMaxOutputTokens()
    // A one-word prompt leaves nearly all of the pre-flight share.
    expect(cap).toBeGreaterThan(14700)
    expect(cap).toBeLessThanOrEqual(14745)
  })

  it('caps a large window at the llama.cpp answer cap', async () => {
    select('mlx', 131072)
    expect(await sentMaxOutputTokens()).toBe(LOCAL_ANSWER_CAP_TOKENS)
  })

  it('sizes the room by the training maximum the engine loads with', async () => {
    select('mlx', 131072)
    contextMocks.getModelMaxCtxTrain.mockResolvedValue(8192)
    const cap = await sentMaxOutputTokens()
    expect(contextMocks.getModelMaxCtxTrain).toHaveBeenCalledWith(
      'mlx',
      'fixture-model'
    )
    expect(cap).toBeLessThanOrEqual(Math.floor(8192 * 0.9))
    expect(cap).toBeGreaterThan(7300)
  })

  it('sends the atomic-engine output limit only to the selected engine', async () => {
    select('atomic-engine', 16384)
    const assistant = { ...assistantsBefore.assistants[0], parameters: {} }
    const setLimit = (limit?: number) => useAssistant.setState({
      assistants: [{ ...assistant, atomic_engine_max_output_tokens: limit }],
      defaultAssistantId: assistant.id,
      pendingAssistant: undefined,
    })
    setLimit(8192)
    expect(await sentMaxOutputTokens()).toBe(8192)
    select('llamacpp-upstream', 16384)
    expect(await sentMaxOutputTokens()).toBeUndefined()
    select('atomic-engine', 16384)
    setLimit(-1)
    expect(await sentMaxOutputTokens()).toBeUndefined()
    setLimit()
    expect(await sentMaxOutputTokens()).toBeUndefined()
  })

  it('keeps the answer length the assistant sets', async () => {
    select('mlx', 16384)
    useAssistant.setState({
      assistants: [
        {
          id: 'capped',
          name: 'Capped',
          parameters: { max_output_tokens: 512 },
        } as never,
      ],
      defaultAssistantId: 'capped',
      pendingAssistant: undefined,
    })
    expect(await sentMaxOutputTokens()).toBe(512)
  })

  it('leaves the server default when the window is unknown', async () => {
    select('mlx')
    expect(await sentMaxOutputTokens()).toBeUndefined()
  })

  it('leaves the server default for a prompt with an image', async () => {
    select('mlx', 16384)
    expect(
      await sentMaxOutputTokens([
        {
          id: 'user-image',
          role: 'user',
          parts: [
            { type: 'text', text: 'what is this?' },
            {
              type: 'file',
              mediaType: 'image/png',
              url: 'data:image/png;base64,iVBORw0KGgo=',
            },
          ],
        },
      ])
    ).toBeUndefined()
  })

  it('sends nothing extra to other local engines', async () => {
    select('llamacpp-upstream', 16384)
    vi.spyOn(ModelFactory, 'countLocalPromptTokens').mockResolvedValue(null)
    expect(await sentMaxOutputTokens()).toBeUndefined()
  })
})

/**
 * Per-chat muted connectors and the tool-cost report: muting a server drops
 * its tools from the request (the server keeps running), and every refresh
 * records what the remaining definitions cost against the model's window.
 */
describe('CustomChatTransport muted connectors and tool cost', () => {
  const linearTools = Array.from({ length: 5 }, (_, i) => ({
    name: `linear_tool_${i}`,
    server: 'linear',
    description: 'A Linear tool with a fairly long description. '.repeat(6),
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Issue id' } },
    },
  }))
  const exaTool = {
    name: 'web_search_exa',
    server: 'exa',
    description: 'Search the web',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  }

  beforeEach(() => {
    useMCPServers.setState({
      mcpServers: { exa: { command: '', args: [], env: {}, active: true } },
    })
    useAppState.setState({
      tools: [...linearTools, exaTool],
      mcpToolNames: new Set([...linearTools.map((t) => t.name), exaTool.name]),
      toolCostReports: {},
    })
    useToolAvailable.setState({ mutedServers: {}, defaultMutedServers: [] })
    useModelProvider.setState((state) => ({
      selectedModel: {
        ...state.selectedModel!,
        capabilities: ['tools'],
        settings: { ctx_len: { controller_props: { value: 2048 } } },
      },
    }))
  })

  const sendAndCaptureTools = async (transport = new CustomChatTransport()) => {
    const doStream = vi.fn(async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] })
          controller.enqueue({
            type: 'finish',
            finishReason: 'stop',
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          })
          controller.close()
        },
      }),
    }))
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue({
      specificationVersion: 'v2',
      provider: 'fixture',
      modelId: 'fixture-model',
      supportedUrls: {},
      doGenerate: vi.fn(),
      doStream,
    } as unknown as LanguageModel)
    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )
    const call = doStream.mock.calls[0]?.[0] as
      | { tools?: Array<{ name: string }> }
      | undefined
    return (call?.tools ?? []).map((t) => t.name).sort()
  }

  it('sends every connector by default and reports the per-server cost', async () => {
    const sent = await sendAndCaptureTools()

    expect(sent).toEqual(
      [...linearTools.map((t) => t.name), exaTool.name].sort()
    )
    const report = useAppState.getState().toolCostReports['']
    expect(report.toolCount).toBe(6)
    expect(report.perServer.map((s) => s.server)).toEqual(['linear', 'exa'])
    expect(report.ctxLen).toBe(2048)
    // 5 verbose tools on a 2k window: Linear is heavy, the total is too.
    expect(report.heavyServers).toEqual(['linear'])
    expect(report.tooHeavy).toBe(true)
  })

  it('offers web search and other MCP tools together on a custom endpoint', async () => {
    const provider = 'My endpoint'
    const id = 'served-model'
    const model = { id, capabilities: getModelCapabilities(provider, id) }
    useModelProvider.setState({
      selectedProvider: provider,
      selectedModel: model,
      providers: [
        {
          provider,
          base_url: 'http://localhost:9999/v1',
          active: true,
          settings: [],
          models: [model],
        },
      ],
    })
    expect(await sendAndCaptureTools()).toEqual(
      [...linearTools.map((tool) => tool.name), exaTool.name].sort()
    )
  })

  it('sends no search tool after startup failed despite an active config', async () => {
    useAppState.setState({ tools: [], mcpToolNames: new Set() })
    expect(await sendAndCaptureTools()).toEqual([])
  })

  it('excludes a disabled search backend even before the tool snapshot refreshes', async () => {
    useMCPServers
      .getState()
      .editServer('exa', { command: '', args: [], env: {}, active: false })
    expect(await sendAndCaptureTools()).toEqual(
      linearTools.map((t) => t.name).sort()
    )
  })

  it('waits for web search that is still connecting before collecting tools', async () => {
    useMCPServers
      .getState()
      .editServer('exa', { command: '', args: [], env: {}, active: false })
    useAppState.setState({
      tools: [...linearTools],
      mcpToolNames: new Set(linearTools.map((t) => t.name)),
    })
    // What the globe does after the handshake: tools in, server active.
    trackMcpActivation(
      'exa',
      new Promise<void>((resolve) =>
        setTimeout(() => {
          useAppState.setState({
            tools: [...linearTools, exaTool],
            mcpToolNames: new Set([
              ...linearTools.map((t) => t.name),
              exaTool.name,
            ]),
          })
          useMCPServers
            .getState()
            .editServer('exa', { command: '', args: [], env: {}, active: true })
          resolve()
        }, 20)
      )
    )

    expect(await sendAndCaptureTools()).toContain(exaTool.name)
  })

  it('removes search on the next turn of an already cached transport', async () => {
    const transport = new CustomChatTransport()
    expect(await sendAndCaptureTools(transport)).toContain(exaTool.name)
    useMCPServers
      .getState()
      .editServer('exa', { command: '', args: [], env: {}, active: false })
    expect(await sendAndCaptureTools(transport)).toEqual(
      linearTools.map((t) => t.name).sort()
    )
  })

  describe('in a secure environment project', () => {
    const inSecureProject = (environment: SecureEnvironment) => {
      useThreads.setState({
        threads: {
          'secure-thread': {
            id: 'secure-thread',
            title: 'Secure',
            updated: 0,
            metadata: { project: { id: 'p1', name: 'P1', updated_at: 0 } },
          },
        },
      } as never)
      useSecureEnvironments.setState({ environments: { p1: environment } })
      // Whether or not the store already loaded, it holds this policy.
      vi.spyOn(getServiceHub().chatExec(), 'secureEnvironments').mockResolvedValue(
        { p1: environment }
      )
      return new CustomChatTransport('', 'secure-thread')
    }

    it('sends only the connectors the project allows', async () => {
      const transport = inSecureProject({
        folders: [],
        network: true,
        allowedMcpServers: ['linear'],
      })

      expect(await sendAndCaptureTools(transport)).toEqual(
        linearTools.map((t) => t.name).sort()
      )
    })

    it('drops web search with the network off even when it is allowed', async () => {
      useMCPServers.setState({
        mcpServers: {
          exa: {
            command: '',
            args: [],
            env: {},
            active: true,
            type: 'http',
            url: 'https://mcp.exa.ai/mcp',
          },
        },
      })
      const transport = inSecureProject({
        folders: [],
        network: false,
        allowedMcpServers: ['exa', 'linear'],
      })

      expect(await sendAndCaptureTools(transport)).toEqual(
        linearTools.map((t) => t.name).sort()
      )
    })
  })

  it('drops a muted connector from the request but keeps the others', async () => {
    useToolAvailable.setState({ defaultMutedServers: ['linear'] })

    const sent = await sendAndCaptureTools()

    expect(sent).toEqual([exaTool.name])
    const report = useAppState.getState().toolCostReports['']
    expect(report.perServer.map((s) => s.server)).toEqual(['exa'])
    expect(report.tooHeavy).toBe(false)
  })

  it('sends every connector for an install that had the Plugins button unpinned', async () => {
    // Hiding the composer's Plugins button never muted anything, and the
    // pin is gone (v4 of the general settings): a stale persisted value
    // must not start to. Only the switches inside the dropdown decide.
    localStorage.setItem(
      localStorageKey.settingGeneral,
      JSON.stringify({ state: { connectorsPinned: false }, version: 3 })
    )
    try {
      await useGeneralSetting.persist.rehydrate()

      const sent = await sendAndCaptureTools()

      expect(sent).toEqual(
        [...linearTools.map((t) => t.name), exaTool.name].sort()
      )
    } finally {
      localStorage.removeItem(localStorageKey.settingGeneral)
    }
  })

  it('never sends a system server (filesystem, fetch) — that is agent-mode tooling', async () => {
    const systemTools = [
      { ...exaTool, name: 'read_file', server: 'filesystem' },
      { ...exaTool, name: 'fetch', server: 'fetch' },
    ]
    useAppState.setState({
      tools: [...linearTools, exaTool, ...systemTools],
      mcpToolNames: new Set([
        ...linearTools.map((t) => t.name),
        exaTool.name,
        ...systemTools.map((t) => t.name),
      ]),
    })

    const sent = await sendAndCaptureTools()

    expect(sent).toEqual(
      [...linearTools.map((t) => t.name), exaTool.name].sort()
    )
    const report = useAppState.getState().toolCostReports['']
    expect(report.perServer.map((s) => s.server)).toEqual(['linear', 'exa'])
  })
})

/**
 * llama.cpp compiles the tool schemas into one GBNF grammar and samples
 * against it, and `maxLength: 10000` becomes a literal `char{0,10000}` there —
 * past what its grammar parser accepts, so the whole request dies with
 * "failed to parse grammar" whether or not a tool is ever called. The bounds
 * are therefore stripped on the way to a llama.cpp engine, and only there.
 */
describe('CustomChatTransport grammar-safe tool schemas', () => {
  const boundedTool = {
    name: 'firecrawl_scrape',
    server: 'firecrawl',
    description: 'Scrape a page',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', maxLength: 2000 },
        prompt: { type: 'string', minLength: 1, maxLength: 10000 },
        formats: {
          type: 'array',
          maxItems: 11,
          items: { type: 'string', maxLength: 40 },
        },
      },
      required: ['url'],
    },
  }

  const useProvider = (provider: string) =>
    useModelProvider.setState((state) => ({
      selectedProvider: provider,
      selectedModel: { ...state.selectedModel!, capabilities: ['tools'] },
      providers: [
        {
          provider,
          active: true,
          api_key: '',
          base_url: 'http://localhost',
          models: [],
          settings: [],
        },
      ] as never,
    }))

  beforeEach(() => {
    useAppState.setState({
      tools: [boundedTool],
      mcpToolNames: new Set([boundedTool.name]),
    })
  })

  const sendAndCaptureSchema = async () => {
    const doStream = vi.fn(async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] })
          controller.enqueue({
            type: 'finish',
            finishReason: 'stop',
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          })
          controller.close()
        },
      }),
    }))
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue({
      specificationVersion: 'v2',
      provider: 'fixture',
      modelId: 'fixture-model',
      supportedUrls: {},
      doGenerate: vi.fn(),
      doStream,
    } as unknown as LanguageModel)
    const transport = new CustomChatTransport()
    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )
    const call = doStream.mock.calls[0]?.[0] as
      | { tools?: Array<{ name: string; inputSchema?: unknown }> }
      | undefined
    return call?.tools?.find((t) => t.name === boundedTool.name)?.inputSchema
  }

  it('strips the size bounds for a llama.cpp engine', async () => {
    useProvider('llamacpp')

    expect(await sendAndCaptureSchema()).toEqual({
      type: 'object',
      properties: {
        url: { type: 'string' },
        prompt: { type: 'string' },
        formats: { type: 'array', items: { type: 'string' } },
      },
      required: ['url'],
    })
  })

  it('strips them for a self-hosted llama.cpp behind an OpenAI-compatible URL', async () => {
    useProvider('llamacpp-server')

    expect(await sendAndCaptureSchema()).toEqual({
      type: 'object',
      properties: {
        url: { type: 'string' },
        prompt: { type: 'string' },
        formats: { type: 'array', items: { type: 'string' } },
      },
      required: ['url'],
    })
  })

  it('leaves the schema untouched for a cloud provider', async () => {
    useProvider('anthropic')

    expect(await sendAndCaptureSchema()).toEqual(boundedTool.inputSchema)
  })
})

describe('CustomChatTransport commands and scripts', () => {
  const idle: ModelStreamPart[] = [
    { type: 'stream-start', warnings: [] },
    {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ]

  beforeEach(() => {
    useChatExecStatus.setState({ status: null })
    seedServiceHub({
      rag: { getTools: vi.fn().mockResolvedValue([]) } as never,
      chatExec: {
        status: vi.fn().mockResolvedValue({
          supported: true,
          os: 'macos',
          shell: 'sh',
          languages: ['python'],
          sandbox: { kind: 'none', reason: null },
          userFolders: [],
        }),
      } as never,
    })
    useModelProvider.setState((state) => ({
      selectedModel: { ...state.selectedModel!, capabilities: ['tools'] },
    }))
  })

  afterEach(() => {
    useChatExecStatus.setState({ status: null })
  })

  async function sentToolNames(): Promise<string[] | undefined> {
    const model = fakeStreamingModel(idle)
    vi.spyOn(ModelFactory, 'createModel').mockResolvedValue(model)
    const transport = new CustomChatTransport('', 'thread-exec')
    await readChunks(
      (await transport.sendMessages({
        chatId: 'chat-1',
        messages: [userMessage],
        abortSignal: undefined,
        trigger: 'submit-message',
        messageId: undefined,
      })) as ReadableStream<Record<string, unknown>>
    )
    const doStream = (
      model as unknown as { doStream: ReturnType<typeof vi.fn> }
    ).doStream
    return (
      doStream.mock.calls[0][0] as { tools?: Array<{ name: string }> }
    ).tools?.map((tool) => tool.name)
  }

  it('offers run_command and run_script to a model that calls tools', async () => {
    expect(await sentToolNames()).toEqual(['run_command', 'run_script'])
  })

  it('offers neither where the machine cannot run them', async () => {
    useChatExecStatus.setState({
      status: {
        supported: false,
        os: 'macos',
        shell: 'sh',
        languages: [],
        sandbox: { kind: 'none', reason: null },
        userFolders: [],
      },
    })
    expect(await sentToolNames()).toBeUndefined()
  })
})
