import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  ModelFactory,
  createLocalStreamingFetch,
  createMistralFetch,
} from '../model-factory'
import type { ProviderObject } from '@janhq/core'
import { invoke } from '@tauri-apps/api/core'
import { fetch as httpFetch } from '@tauri-apps/plugin-http'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { ModelsService } from '@/services/models/types'
import { seedServiceHub } from '@/test/service-hub'

// Mock the Tauri invoke function
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null
  },
}))

// Mock the Tauri HTTP plugin
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: vi.fn(),
}))

// Mock the AI SDK providers
vi.mock('@ai-sdk/openai-compatible', () => {
  const MockChatModel = vi.fn().mockImplementation(() => ({
    type: 'foundation-models',
    modelId: 'apple/on-device',
  }))
  return {
    createOpenAICompatible: vi.fn(() => ({
      languageModel: vi.fn(() => ({ type: 'openai-compatible' })),
    })),
    OpenAICompatibleChatLanguageModel: MockChatModel,
    MetadataExtractor: vi.fn(),
  }
})

vi.mock('@ai-sdk/anthropic', () => ({
  createAnthropic: vi.fn(() => vi.fn(() => ({ type: 'anthropic' }))),
}))

vi.mock('ai', () => ({
  wrapLanguageModel: vi.fn(({ model }) => model),
  extractReasoningMiddleware: vi.fn(() => ({})),
}))

const mockStartModel = vi.fn().mockResolvedValue(undefined)

const mockedInvoke = vi.mocked(invoke)

describe('ModelFactory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateFoundationModelsAvailabilityCache()
  })

  describe('createModel', () => {
    it('should create an Anthropic model for anthropic provider', async () => {
      const provider: ProviderObject = {
        provider: 'anthropic',
        api_key: 'test-api-key',
        base_url: 'https://api.anthropic.com/v1',
        models: [],
        settings: [],
        active: true,
        custom_header: [{ header: 'anthropic-version', value: '2023-06-01' }],
      }

      const model = await ModelFactory.createModel('claude-3-opus', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('anthropic')
    })

    it('should create a Google model for google provider', async () => {
      const provider: ProviderObject = {
        provider: 'google',
        api_key: 'test-api-key',
        base_url: 'https://generativelanguage.googleapis.com/v1',
        models: [],
        settings: [],
        active: true,
      }

      const model = await ModelFactory.createModel('gemini-pro', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('openai-compatible')
    })

    it('should create a Google model for gemini provider', async () => {
      const provider: ProviderObject = {
        provider: 'gemini',
        api_key: 'test-api-key',
        base_url: 'https://generativelanguage.googleapis.com/v1',
        models: [],
        settings: [],
        active: true,
      }

      const model = await ModelFactory.createModel('gemini-pro', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('openai-compatible')
    })

    it('should create an OpenAI-compatible model for openai provider', async () => {
      const provider: ProviderObject = {
        provider: 'openai',
        api_key: 'test-api-key',
        base_url: 'https://api.openai.com/v1',
        models: [],
        settings: [],
        active: true,
      }

      const model = await ModelFactory.createModel('gpt-4', provider)
      expect(model).toBeDefined()
    })

    it('should create an OpenAI-compatible model for groq provider', async () => {
      const provider: ProviderObject = {
        provider: 'groq',
        api_key: 'test-api-key',
        base_url: 'https://api.groq.com/openai/v1',
        models: [],
        settings: [],
        active: true,
      }

      const model = await ModelFactory.createModel('llama-3', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('openai-compatible')
    })

    it('should create an OpenAI-compatible model for minimax provider', async () => {
      const provider: ProviderObject = {
        provider: 'minimax',
        api_key: 'test-api-key',
        base_url: 'https://api.minimax.io/v1',
        models: [],
        settings: [],
        active: true,
      }

      const model = await ModelFactory.createModel('MiniMax-M2.7', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('openai-compatible')
    })

    // A registry cloud has to be named in the factory's switch: the `default`
    // branch is for user-added endpoints and forwards the local-only parameter
    // bag (`top_k`, `repeat_penalty`, …), which strict upstreams reject.
    it.each([
      ['aimlapi', false],
      ['openrouter', false],
      ['orcarouter', false],
      ['edenai', false],
      ['cheaperinference', false],
      ['custom', true],
    ])(
      'forwards local-only parameters to %s: %s',
      async (providerName, forwarded) => {
        const provider: ProviderObject = {
          provider: providerName,
          api_key: 'test-api-key',
          base_url: 'https://api.example.com/v1',
          models: [],
          settings: [],
          active: true,
        }

        await ModelFactory.createModel('some/model', provider, { top_k: 40 })

        const { fetch } = vi.mocked(createOpenAICompatible).mock.calls.at(-1)![0]
        await fetch!('https://api.example.com/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ model: 'some/model' }),
        })
        const sent = JSON.parse(
          vi.mocked(httpFetch).mock.calls.at(-1)![1]!.body as string
        )
        expect('top_k' in sent).toBe(forwarded)
      }
    )

    // #381: Mistral answers 400 to `reasoning_effort` on a model without
    // reasoning, and takes only its own values on the ones with it.
    it.each([
      ['mistral-small-2506', { reasoning_effort: 'low' }, undefined],
      ['mistral-large-4-0', { reasoning_effort: 'max' }, 'high'],
      ['zai-glm-5-3', { reasoning_effort: 'max' }, 'max'],
    ])(
      'sends %s only an effort it takes',
      async (modelId, override, expected) => {
        const provider: ProviderObject = {
          provider: 'mistral',
          api_key: 'test-api-key',
          base_url: 'https://api.mistral.ai/v1',
          models: [],
          settings: [],
          active: true,
        }
        vi.mocked(httpFetch).mockResolvedValueOnce(
          new Response('{}', { status: 200 })
        )

        await ModelFactory.createModel(modelId, provider, {}, override)

        const { fetch } = vi
          .mocked(createOpenAICompatible)
          .mock.calls.at(-1)![0]
        await fetch!('https://api.example.com/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ model: modelId }),
        })
        const sent = JSON.parse(
          vi.mocked(httpFetch).mock.calls.at(-1)![1]!.body as string
        )
        expect(sent.reasoning_effort).toBe(expected)
      }
    )

    it('uses the compatible API for an existing custom server named vLLM', async () => {
      const model = await ModelFactory.createModel('served-model', {
        provider: 'vLLM', custom_endpoint: true, active: true,
        base_url: 'http://inference.lan:8000/v1', settings: [], models: [],
      })
      expect(model.type).toBe('openai-compatible')
    })

    it('should handle custom headers for OpenAI-compatible providers', async () => {
      const provider: ProviderObject = {
        provider: 'custom',
        api_key: 'test-api-key',
        base_url: 'https://custom.api.com/v1',
        models: [],
        settings: [],
        active: true,
        custom_header: [{ header: 'X-Custom-Header', value: 'custom-value' }],
      }

      const model = await ModelFactory.createModel('custom-model', provider)
      expect(model).toBeDefined()
      expect(model.type).toBe('openai-compatible')
    })
  })

  describe('foundation-models provider', () => {
    const foundationModelsProvider: ProviderObject = {
      provider: 'foundation-models',
      models: [],
      settings: [],
      active: true,
    }

    it('should throw with notEligible message when device is not eligible', async () => {
      mockedInvoke.mockResolvedValueOnce({ status: 'notEligible' })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'Apple Intelligence is not supported on this device. An Apple Silicon Mac (M1 or later) with macOS 26+ is required.'
      )

      expect(mockedInvoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'GET',
        path: '/runtimes/foundation-models/availability',
        body: null,
      })
    })

    it('caches the availability answer across models', async () => {
      mockedInvoke.mockResolvedValueOnce({ status: 'notEligible' })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow('Apple Intelligence is not supported on this device.')
      await expect(
        ModelFactory.getFoundationModelsAvailability()
      ).resolves.toBe('notEligible')
      expect(mockedInvoke).toHaveBeenCalledTimes(1)
    })

    it('should throw when Apple Intelligence is not enabled', async () => {
      mockedInvoke.mockResolvedValueOnce({
        status: 'appleIntelligenceNotEnabled',
      })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'Apple Intelligence is not enabled. Please enable it in System Settings > Apple Intelligence & Siri.'
      )
    })

    it('should throw when the model is not ready', async () => {
      mockedInvoke.mockResolvedValueOnce({ status: 'modelNotReady' })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'The Apple on-device model is still preparing. Please wait and try again shortly.'
      )
    })

    it('should throw when the server binary is missing', async () => {
      mockedInvoke.mockResolvedValueOnce({ status: 'binaryNotFound' })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'The Foundation Models server binary is missing. Please reinstall the app.'
      )
    })

    it('should throw with generic unavailable message for unknown status', async () => {
      mockedInvoke.mockResolvedValueOnce({ status: 'unavailable' })

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'Apple Foundation Models are currently unavailable on this device.'
      )
    })

    it('should throw when available but no session is found after start', async () => {
      mockedInvoke
        .mockResolvedValueOnce({ status: 'available' }) // availability from the core
        .mockResolvedValueOnce(null) // resolve_local_session

      await expect(
        ModelFactory.createModel('apple/on-device', foundationModelsProvider)
      ).rejects.toThrow(
        'No running Foundation Models session. The server may have failed to start'
      )
    })

    it('should create a model when available and session exists', async () => {
      mockedInvoke
        .mockResolvedValueOnce({ status: 'available' }) // availability from the core
        .mockResolvedValueOnce({
          // resolve_local_session
          pid: 12345,
          port: 9876,
          model_id: 'apple/on-device',
          api_key: 'test-session-key',
        })

      const model = await ModelFactory.createModel(
        'apple/on-device',
        foundationModelsProvider
      )

      expect(model).toBeDefined()
      expect(mockStartModel).toHaveBeenCalledWith(
        foundationModelsProvider,
        'apple/on-device'
      )
      expect(mockedInvoke).toHaveBeenCalledTimes(2)
      expect(mockedInvoke).toHaveBeenLastCalledWith('resolve_local_session', {
        provider: 'foundation-models',
        modelId: 'apple/on-device',
      })
    })
  })
})

describe('ModelFactory tensorrt-llm provider', () => {
  const tensorrtProvider = {
    provider: 'tensorrt-llm',
    // Never used for a local engine: requests go to the session the core serves.
    base_url: 'http://example.invalid/v1',
    api_key: '',
    settings: [],
    models: [],
    active: true,
  } as unknown as ProviderObject

  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateLocalSessionCache('tensorrt-llm')
  })

  it('starts the model through the core and talks to its session gateway with the session key', async () => {
    mockedInvoke.mockResolvedValue({
      // What the Rust resolver hands back for a container session (protocol 2).
      pid: null,
      port: 4001,
      model_id: 'qwen3-8b',
      api_key: 'gateway-key',
      execution: 'container',
      generation: 'g-1',
    })
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )

    await ModelFactory.createModel('qwen3-8b', tensorrtProvider)

    expect(mockStartModel).toHaveBeenCalledWith(tensorrtProvider, 'qwen3-8b')
    expect(mockedInvoke).toHaveBeenCalledWith('resolve_local_session', {
      provider: 'tensorrt-llm',
      modelId: 'qwen3-8b',
    })
    const [modelId, config] = vi.mocked(OpenAICompatibleChatLanguageModel)
      .mock.calls[0] as unknown as [
      string,
      {
        provider: string
        url: (options: { path: string }) => string
        headers: () => Record<string, string>
      },
    ]
    expect(modelId).toBe('qwen3-8b')
    expect(config.provider).toBe('tensorrt-llm')
    expect(config.url({ path: '/chat/completions' })).toBe(
      'http://127.0.0.1:4001/v1/chat/completions'
    )
    expect(config.headers().Authorization).toBe('Bearer gateway-key')
  })

  /** Build the model with a llama.cpp parameter bag; return the fetch the AI SDK would call. */
  async function tensorrtFetch(
    route: (command: string, args: Record<string, unknown>) => unknown
  ) {
    mockedInvoke.mockImplementation(async (command, args) =>
      route(command, (args ?? {}) as Record<string, unknown>)
    )
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel('Qwen/Qwen3-1.7B', tensorrtProvider, {
      temperature: 0.6,
      top_k: 20,
      repeat_penalty: 1.1,
      n_predict: -1,
      cache_prompt: true,
      ctx_len: 8192,
      reasoning_format: 'deepseek',
      timings_per_token: true,
      parallel_tool_calls: false,
    })
    const [, config] = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0] as unknown as [string, { fetch: typeof fetch }]
    return config.fetch
  }

  const trtSession = {
    pid: null,
    port: 4001,
    model_id: 'Qwen/Qwen3-1.7B',
    api_key: 'gateway-key',
    execution: 'container',
    generation: 'g-1',
  }

  it('sends trtllm-serve only the fields it reads and shows its refusal message', async () => {
    let sentBody = ''
    const chatFetch = await tensorrtFetch((command, args) => {
      if (command === 'resolve_local_session') return trtSession
      if (command === 'stream_local_http') {
        sentBody = args.body as string
        return Promise.reject(
          'HTTP 400: {"object":"error","message":"tool_choice requires tools","type":"BadRequestError","param":null,"code":400}'
        )
      }
      return null
    })

    const response = await chatFetch(
      'http://localhost:4001/v1/chat/completions',
      {
        method: 'POST',
        body: JSON.stringify({
          model: 'Qwen/Qwen3-1.7B',
          messages: [{ role: 'user', content: 'hi' }],
          stream: true,
          stream_options: { include_usage: true },
          tool_choice: 'auto',
        }),
      }
    )

    expect(JSON.parse(sentBody)).toEqual({
      model: 'Qwen/Qwen3-1.7B',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.6,
      top_k: 20,
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message: 'tool_choice requires tools',
        type: 'BadRequestError',
        code: 400,
      },
    })
    // No response_format asked for: the core is not asked about structured output.
    expect(mockedInvoke).not.toHaveBeenCalledWith(
      'atomic_core_call',
      expect.anything()
    )
  })

  it('keeps response_format only when the core says the family has structured output', async () => {
    const sent: string[] = []
    let structured = true
    const responseFormat = { type: 'json_object' }
    const chatFetch = await tensorrtFetch((command, args) => {
      if (command === 'resolve_local_session') return trtSession
      if (command === 'atomic_core_call') {
        expect(args.path).toBe('/models/tensorrt-llm/Qwen/Qwen3-1.7B/capabilities')
        return { tools: true, structured_output: structured }
      }
      if (command === 'stream_local_http') {
        sent.push(args.body as string)
        return Promise.reject('HTTP 400: {"error":{"message":"stop here"}}')
      }
      return null
    })
    const send = () =>
      chatFetch('http://localhost:4001/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: 'm',
          messages: [],
          response_format: responseFormat,
        }),
      })

    await send()
    expect(JSON.parse(sent[0]).response_format).toEqual(responseFormat)

    // The answer is kept for the model object's life; a new model asks again.
    structured = false
    vi.mocked(
      (await import('@ai-sdk/openai-compatible')).OpenAICompatibleChatLanguageModel
    ).mockClear()
    ModelFactory.invalidateLocalSessionCache('tensorrt-llm')
    const plainFetch = await tensorrtFetch((command, args) => {
      if (command === 'resolve_local_session') return trtSession
      if (command === 'atomic_core_call') return { structured_output: structured }
      if (command === 'stream_local_http') {
        sent.push(args.body as string)
        return Promise.reject('HTTP 400: {"error":{"message":"stop here"}}')
      }
      return null
    })
    await plainFetch('http://localhost:4001/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model: 'm',
        messages: [],
        response_format: responseFormat,
      }),
    })
    expect(JSON.parse(sent[1])).not.toHaveProperty('response_format')
  })

  it('fails with the provider named when the core serves no session after the start', async () => {
    mockedInvoke.mockResolvedValue(null)

    await expect(
      ModelFactory.createModel('qwen3-8b', tensorrtProvider)
    ).rejects.toThrow('No running TensorRT-LLM session found for model: qwen3-8b')
  })
})

describe('ModelFactory foundry-local provider (change add-foundry-local)', () => {
  const foundryProvider = {
    provider: 'foundry-local',
    base_url: 'http://example.invalid/v1',
    api_key: '',
    settings: [],
    models: [],
    active: true,
  } as unknown as ProviderObject

  const session = {
    pid: 5151,
    port: 4101,
    model_id: 'qwen3-4b-generic-gpu',
    api_key: 'foundry-key',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateLocalSessionCache('foundry-local')
  })

  async function foundryModel(
    route: (command: string, args: Record<string, unknown>) => unknown
  ) {
    mockedInvoke.mockImplementation(async (command, args) =>
      route(command, (args ?? {}) as Record<string, unknown>)
    )
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel('qwen3-4b-generic-gpu', foundryProvider, {
      temperature: 0.7,
      top_k: 20,
      repeat_penalty: 1.1,
      n_predict: -1,
      cache_prompt: true,
      reasoning_format: 'deepseek',
    })
    const [modelId, config] = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0] as unknown as [
      string,
      {
        provider: string
        url: (options: { path: string }) => string
        headers: () => Record<string, string>
        fetch: typeof fetch
      },
    ]
    return { modelId, config }
  }

  it('starts the model through the core and talks to its session gateway with the session key', async () => {
    const { modelId, config } = await foundryModel((command) =>
      command === 'resolve_local_session' ? session : null
    )

    expect(mockStartModel).toHaveBeenCalledWith(foundryProvider, 'qwen3-4b-generic-gpu')
    expect(modelId).toBe('qwen3-4b-generic-gpu')
    expect(config.provider).toBe('foundry-local')
    expect(config.url({ path: '/chat/completions' })).toBe(
      'http://127.0.0.1:4101/v1/chat/completions'
    )
    expect(config.headers().Authorization).toBe('Bearer foundry-key')
  })

  it('sends the Foundry Local server only OpenAI fields: no llama.cpp knobs, no response_format', async () => {
    let sentBody = ''
    const { config } = await foundryModel((command, args) => {
      if (command === 'resolve_local_session') return session
      if (command === 'stream_local_http') {
        sentBody = args.body as string
        return Promise.reject('HTTP 400: {"error":{"message":"stop here"}}')
      }
      return null
    })

    await config.fetch('http://localhost:4101/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model: 'qwen3-4b-generic-gpu',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
        stream_options: { include_usage: true },
        response_format: { type: 'json_object' },
        tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
        tool_choice: 'auto',
        chat_template_kwargs: { enable_thinking: false },
      }),
    })

    expect(JSON.parse(sentBody)).toEqual({
      model: 'qwen3-4b-generic-gpu',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: 'auto',
      temperature: 0.7,
    })
  })

  it('fails with the provider named when the core serves no session after the start', async () => {
    mockedInvoke.mockResolvedValue(null)

    await expect(
      ModelFactory.createModel('qwen3-4b-generic-gpu', foundryProvider)
    ).rejects.toThrow('No running Foundry Local session found for model: qwen3-4b-generic-gpu')
  })
})

describe('ModelFactory litert-lm provider (change add-litert-lm-runtime)', () => {
  const liteRtProvider = {
    provider: 'litert-lm',
    base_url: 'http://example.invalid/v1',
    api_key: '',
    settings: [],
    models: [],
    active: true,
  } as unknown as ProviderObject

  const session = {
    pid: 6161,
    port: 4202,
    model_id: 'gemma-4-e4b-it-gpu',
    api_key: 'litert-key',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateLocalSessionCache('litert-lm')
  })

  async function liteRtModel(
    route: (command: string, args: Record<string, unknown>) => unknown
  ) {
    mockedInvoke.mockImplementation(async (command, args) =>
      route(command, (args ?? {}) as Record<string, unknown>)
    )
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel('gemma-4-e4b-it-gpu', liteRtProvider, {
      temperature: 0.7,
      top_k: 20,
      repeat_penalty: 1.1,
      n_predict: -1,
      cache_prompt: true,
      reasoning_format: 'deepseek',
    })
    const [modelId, config] = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0] as unknown as [
      string,
      {
        provider: string
        url: (options: { path: string }) => string
        headers: () => Record<string, string>
        fetch: typeof fetch
      },
    ]
    return { modelId, config }
  }

  async function sentBodyFor(request: Record<string, unknown>) {
    let sentBody = ''
    const { config } = await liteRtModel((command, args) => {
      if (command === 'resolve_local_session') return session
      if (command === 'stream_local_http') {
        sentBody = args.body as string
        return Promise.reject('HTTP 400: {"error":{"message":"stop here"}}')
      }
      return null
    })
    await config.fetch('http://localhost:4202/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify(request),
    })
    return JSON.parse(sentBody)
  }

  it('starts the model through the core and talks to its session gateway with the session key', async () => {
    const { modelId, config } = await liteRtModel((command) =>
      command === 'resolve_local_session' ? session : null
    )

    expect(mockStartModel).toHaveBeenCalledWith(liteRtProvider, 'gemma-4-e4b-it-gpu')
    expect(modelId).toBe('gemma-4-e4b-it-gpu')
    expect(config.provider).toBe('litert-lm')
    expect(config.url({ path: '/chat/completions' })).toBe(
      'http://127.0.0.1:4202/v1/chat/completions'
    )
    expect(config.headers().Authorization).toBe('Bearer litert-key')
  })

  it('sends the host what it reads: OpenAI fields, top_k, response_format and the thinking switch; no llama.cpp knobs', async () => {
    const body = await sentBodyFor({
      model: 'gemma-4-e4b-it-gpu',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: 'json_object' },
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: 'auto',
      chat_template_kwargs: { enable_thinking: false },
    })

    expect(body).toEqual({
      model: 'gemma-4-e4b-it-gpu',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: 'json_object' },
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: 'auto',
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0.7,
      top_k: 20,
    })
  })

  it('leaves out a tool_choice the host refuses (a named function, required); auto is its default', async () => {
    const body = await sentBodyFor({
      model: 'gemma-4-e4b-it-gpu',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: { type: 'function', function: { name: 'f' } },
    })

    expect(body.tools).toHaveLength(1)
    expect(body).not.toHaveProperty('tool_choice')
  })

  it('fails with the provider named when the core serves no session after the start', async () => {
    mockedInvoke.mockResolvedValue(null)

    await expect(
      ModelFactory.createModel('gemma-4-e4b-it-gpu', liteRtProvider)
    ).rejects.toThrow('No running LiteRT-LM session found for model: gemma-4-e4b-it-gpu')
  })
})

describe('ModelFactory geniex provider (change add-geniex-runtime)', () => {
  const geniexProvider = {
    provider: 'geniex',
    base_url: 'http://example.invalid/v1',
    api_key: '',
    settings: [],
    models: [],
    active: true,
  } as unknown as ProviderObject

  const session = {
    pid: 7171,
    port: 4303,
    model_id: 'qwen3-4b',
    api_key: 'geniex-key',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateLocalSessionCache('geniex')
  })

  async function geniexModel(
    route: (command: string, args: Record<string, unknown>) => unknown
  ) {
    mockedInvoke.mockImplementation(async (command, args) =>
      route(command, (args ?? {}) as Record<string, unknown>)
    )
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel('qwen3-4b', geniexProvider, {
      temperature: 0.7,
      top_k: 20,
      repeat_penalty: 1.1,
      n_predict: -1,
      cache_prompt: true,
      reasoning_format: 'deepseek',
    })
    const [modelId, config] = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0] as unknown as [
      string,
      {
        provider: string
        url: (options: { path: string }) => string
        headers: () => Record<string, string>
        fetch: typeof fetch
      },
    ]
    return { modelId, config }
  }

  async function sentBodyFor(request: Record<string, unknown>) {
    let sentBody = ''
    const { config } = await geniexModel((command, args) => {
      if (command === 'resolve_local_session') return session
      if (command === 'stream_local_http') {
        sentBody = args.body as string
        return Promise.reject('HTTP 400: {"error":{"message":"stop here"}}')
      }
      return null
    })
    await config.fetch('http://localhost:4303/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify(request),
    })
    return JSON.parse(sentBody)
  }

  it('starts the model through the core and talks to its session gateway with the session key', async () => {
    // spec geniex-runtime "Сессия отдаётся через шлюз core".
    const { modelId, config } = await geniexModel((command) =>
      command === 'resolve_local_session' ? session : null
    )

    expect(mockStartModel).toHaveBeenCalledWith(geniexProvider, 'qwen3-4b')
    expect(modelId).toBe('qwen3-4b')
    expect(config.provider).toBe('geniex')
    expect(config.url({ path: '/chat/completions' })).toBe(
      'http://127.0.0.1:4303/v1/chat/completions'
    )
    expect(config.headers().Authorization).toBe('Bearer geniex-key')
  })

  it('sends the host what it reads: OpenAI fields, top_k, response_format and the thinking switch; no llama.cpp knobs', async () => {
    // spec geniex-runtime "Сервер хоста отвечает как OpenAI chat completions".
    const body = await sentBodyFor({
      model: 'qwen3-4b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'a', schema: { type: 'object' } },
      },
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: 'auto',
      chat_template_kwargs: { enable_thinking: false },
    })

    expect(body).toEqual({
      model: 'qwen3-4b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'a', schema: { type: 'object' } },
      },
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: 'auto',
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0.7,
      top_k: 20,
    })
  })

  it('leaves out a tool_choice the host answers 400 to (a named function); auto is its default', async () => {
    const body = await sentBodyFor({
      model: 'qwen3-4b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'f', parameters: {} } }],
      tool_choice: { type: 'function', function: { name: 'f' } },
    })

    expect(body.tools).toHaveLength(1)
    expect(body).not.toHaveProperty('tool_choice')
  })

  it('fails with the provider named when the core serves no session after the start', async () => {
    mockedInvoke.mockResolvedValue(null)

    await expect(
      ModelFactory.createModel('qwen3-4b', geniexProvider)
    ).rejects.toThrow('No running GenieX session found for model: qwen3-4b')
  })
})

describe('countLocalPromptTokens', () => {
  const session = { port: 4242, api_key: 'k', model_id: 'm' }

  beforeEach(() => {
    ModelFactory.invalidateLocalSessionCache('llamacpp-upstream', 'm')
  })

  it('renders the prompt through /apply-template WITH tools and tokenizes it', async () => {
    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === 'resolve_local_session') return session
      const { url } = args as { url: string; body: string }
      if (url.endsWith('/apply-template')) {
        const body = JSON.parse((args as { body: string }).body)
        expect(body.tools).toHaveLength(1)
        expect(body.messages[0]).toEqual({ role: 'user', content: 'yo' })
        return JSON.stringify({ prompt: '<rendered prompt>' })
      }
      if (url.endsWith('/tokenize')) {
        expect(JSON.parse((args as { body: string }).body)).toEqual({
          content: '<rendered prompt>',
        })
        return JSON.stringify({ tokens: [1, 2, 3, 4, 5] })
      }
      throw new Error(`unexpected ${cmd} ${url}`)
    })

    const count = await ModelFactory.countLocalPromptTokens(
      'llamacpp-upstream',
      'm',
      undefined,
      {
        messages: [{ role: 'user', content: 'yo' }],
        tools: [{ type: 'function', function: { name: 't', parameters: {} } }],
      }
    )

    expect(count).toBe(5)
    expect(mockedInvoke).toHaveBeenCalledWith(
      'post_local_http',
      expect.objectContaining({
        url: 'http://127.0.0.1:4242/apply-template',
        timeoutSecs: 3,
      })
    )
  })

  it('returns null instead of throwing when the engine cannot answer', async () => {
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === 'resolve_local_session') return session
      throw new Error('timeout')
    })
    expect(
      await ModelFactory.countLocalPromptTokens('llamacpp-upstream', 'm', undefined, {
        messages: [],
      })
    ).toBeNull()
  })
})

describe('createLocalStreamingFetch error mapping', () => {
  it('turns a context-overflow 500 into a non-retryable 400 with the same body', async () => {
    const body = JSON.stringify({
      error: {
        code: 500,
        message:
          'the request exceeds the available context size. Try increasing context size or enable context shift',
      },
    })
    mockedInvoke.mockRejectedValueOnce(`HTTP 500: ${body}`)
    const localFetch = createLocalStreamingFetch(vi.fn(), {})

    const response = await localFetch('http://localhost:4242/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ messages: [] }),
    })

    expect(response.status).toBe(400)
    expect(await response.text()).toBe(body)
  })

  it('leaves other 5xx untouched', async () => {
    mockedInvoke.mockRejectedValueOnce('HTTP 503: {"error":{"message":"loading"}}')
    const localFetch = createLocalStreamingFetch(vi.fn(), {})
    const response = await localFetch('http://localhost:4242/v1/chat/completions', {
      method: 'POST',
      body: '{}',
    })
    expect(response.status).toBe(503)
  })
})

// ATO-550: Stop ended only the JS stream; Rust kept reading, the connection stayed open, and a
// one-slot llama-server finished the abandoned answer while the next message waited behind it.
describe('createLocalStreamingFetch cancellation', () => {
  type ChunkChannel = { onmessage: (message: { data: string; done?: boolean }) => void }

  /** A stream that has sent one chunk and stays open, and the cancels asked for. */
  const openStream = () => {
    const calls: {
      streamId?: string
      cancelled: string[]
      channel?: ChunkChannel
    } = {
      cancelled: [],
    }
    mockedInvoke.mockImplementation((command, args) => {
      const payload = args as { requestId: string; onChunk: ChunkChannel }
      if (command === 'stream_local_http') {
        calls.streamId = payload.requestId
        calls.channel = payload.onChunk
        queueMicrotask(() => payload.onChunk.onmessage({ data: 'data: {"x":1}\n\n' }))
        return new Promise(() => {})
      }
      if (command === 'cancel_local_stream') {
        calls.cancelled.push(payload.requestId)
        return Promise.resolve()
      }
      return Promise.resolve(null)
    })
    return calls
  }

  const send = (signal?: AbortSignal) =>
    createLocalStreamingFetch(vi.fn(), {})('http://localhost:4242/v1/chat/completions', {
      method: 'POST',
      body: '{}',
      signal,
    })

  beforeEach(() => {
    mockedInvoke.mockReset()
  })

  it('asks Rust to drop the connection of the request the signal aborts', async () => {
    const calls = openStream()
    const controller = new AbortController()
    const response = await send(controller.signal)
    expect(response.status).toBe(200)
    expect(calls.streamId).toMatch(/^[0-9a-f-]{36}$/)

    controller.abort()
    controller.abort()

    expect(calls.cancelled).toEqual([calls.streamId])
  })

  it('asks the same when the reader walks away', async () => {
    const calls = openStream()
    const response = await send()
    await response.body?.cancel()
    expect(calls.cancelled).toEqual([calls.streamId])
  })

  it('cancels nothing once the stream has ended', async () => {
    const calls = openStream()
    const controller = new AbortController()
    const response = await send(controller.signal)
    calls.channel?.onmessage({ data: '', done: true })
    expect(await response.text()).toBe('data: {"x":1}\n\n')

    controller.abort()

    expect(calls.cancelled).toEqual([])
  })
})

/**
 * #381: Mistral's reasoning models answer with `content` as a list of chunks —
 * always for GLM, and whenever Small 4 / Large 4 think. Fixtures follow
 * https://docs.mistral.ai/studio/conversations/reasoning: the thinking phase
 * streams a `thinking` chunk, the transition one list with the closing
 * `thinking` chunk and the first `text` chunk, the answer plain strings.
 */
describe('createMistralFetch', () => {
  const chunk = (
    delta: Record<string, unknown>,
    finish: string | null = null
  ) =>
    `data: ${JSON.stringify({
      id: 'cmpl-1',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'zai-glm-5-3',
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`
  const thinking = (text: string, extra: Record<string, unknown> = {}) => ({
    type: 'thinking',
    thinking: [{ type: 'text', text }],
    ...extra,
  })
  const SSE = [
    chunk({ role: 'assistant', content: [thinking('Two plus ')] }),
    chunk({ content: [thinking('two.')] }),
    chunk({
      content: [
        thinking('', { closed: true }),
        { type: 'text', text: 'It is' },
      ],
    }),
    chunk({ content: ' 4.' }),
    chunk({ content: '' }, 'stop'),
    'data: [DONE]\n\n',
  ].join('')

  /** A body split mid-line, the way a socket delivers it. */
  const sseResponse = (text: string) => {
    const bytes = new TextEncoder().encode(text)
    const cut = Math.floor(bytes.length / 3)
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0, cut))
          controller.enqueue(bytes.slice(cut, cut * 2))
          controller.enqueue(bytes.slice(cut * 2))
          controller.close()
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    )
  }

  const NON_STREAMING = {
    id: 'cmpl-2',
    object: 'chat.completion',
    created: 1,
    model: 'zai-glm-5-3',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: [
            thinking('Two plus two.'),
            { type: 'text', text: 'It is 4.' },
          ],
        },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
  }

  const URL = 'https://api.mistral.test/v1/chat/completions'
  const request = (body: Record<string, unknown>) => ({
    method: 'POST',
    body: JSON.stringify(body),
  })
  const dataLines = (text: string) =>
    text
      .split('\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)))

  it('rewrites streamed chunk lists into content and reasoning_content', async () => {
    const inner = vi.fn().mockResolvedValue(sseResponse(SSE))
    const response = await createMistralFetch(inner, {})(
      URL,
      request({ model: 'zai-glm-5-3', stream: true, messages: [] })
    )
    const deltas = dataLines(await response.text()).map(
      (payload) => payload.choices[0].delta
    )

    expect(deltas).toEqual([
      { role: 'assistant', content: '', reasoning_content: 'Two plus ' },
      { content: '', reasoning_content: 'two.' },
      { content: 'It is' },
      { content: ' 4.' },
      { content: '' },
    ])
  })

  it('rewrites a non-streamed chunk list the same way', async () => {
    const inner = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(NON_STREAMING)))
    const response = await createMistralFetch(inner, {})(
      URL,
      request({ model: 'zai-glm-5-3', messages: [] })
    )
    const { message } = (await response.json()).choices[0]
    expect(message.content).toBe('It is 4.')
    expect(message.reasoning_content).toBe('Two plus two.')
  })

  it('retries once without reasoning_effort when Mistral rejects it', async () => {
    const rejection = JSON.stringify({
      object: 'error',
      message: "reasoning_effort='low' is not supported for this model.",
      type: 'invalid_request_error',
      code: '3051',
    })
    const inner = vi
      .fn()
      .mockResolvedValueOnce(new Response(rejection, { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(NON_STREAMING)))

    const response = await createMistralFetch(inner, {
      reasoning_effort: 'low',
    })(URL, request({ model: 'mistral-medium-2508', messages: [] }))

    expect(response.status).toBe(200)
    expect(inner).toHaveBeenCalledTimes(2)
    const bodies = inner.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(bodies[0].reasoning_effort).toBe('low')
    expect('reasoning_effort' in bodies[1]).toBe(false)
  })

  it('surfaces any other 400 unchanged', async () => {
    const inner = vi
      .fn()
      .mockResolvedValue(
        new Response('{"message":"bad tools"}', { status: 400 })
      )
    const response = await createMistralFetch(inner, {
      reasoning_effort: 'low',
    })(URL, request({ model: 'zai-glm-5-3', messages: [] }))
    expect(response.status).toBe(400)
    expect(inner).toHaveBeenCalledTimes(1)
  })

  it('sends earlier thinking back as a thinking chunk, never as reasoning_content', async () => {
    const history = (model: string) =>
      request({
        model,
        messages: [
          { role: 'user', content: 'What is 2+2?' },
          {
            role: 'assistant',
            content: 'It is 4.',
            reasoning_content: 'Two plus two.',
          },
          { role: 'user', content: 'And 3+3?' },
        ],
      })
    const inner = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(NON_STREAMING))
    )
    const mistralFetch = createMistralFetch(inner, {})

    await mistralFetch(URL, history('zai-glm-5-3'))
    await mistralFetch(URL, history('mistral-small-2506'))

    const [glm, small] = inner.mock.calls.map(
      ([, init]) => JSON.parse(init!.body as string).messages[1]
    )
    expect(glm).toEqual({
      role: 'assistant',
      content: [
        {
          type: 'thinking',
          thinking: [{ type: 'text', text: 'Two plus two.' }],
        },
        { type: 'text', text: 'It is 4.' },
      ],
    })
    expect(small).toEqual({ role: 'assistant', content: 'It is 4.' })
  })

  describe('through the OpenAI-compatible client', () => {
    const realModel = async (fetch: typeof globalThis.fetch) => {
      const { createOpenAICompatible: create } = await vi.importActual<
        typeof import('@ai-sdk/openai-compatible')
      >('@ai-sdk/openai-compatible')
      return create({
        name: 'mistral',
        baseURL: 'https://api.mistral.test/v1',
        fetch,
      }).languageModel('zai-glm-5-3')
    }
    const prompt = [
      {
        role: 'user' as const,
        content: [{ type: 'text' as const, text: '2+2?' }],
      },
    ]
    const readParts = async (stream: ReadableStream<{ type: string }>) => {
      const parts: Array<Record<string, unknown>> = []
      const reader = stream.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return parts
        parts.push(value as Record<string, unknown>)
      }
    }

    it('fails type validation on the raw stream (the reported bug)', async () => {
      const model = await realModel(
        vi.fn(async () => sseResponse(SSE)) as unknown as typeof fetch
      )
      const { stream } = await model.doStream({ prompt })
      const parts = await readParts(stream)
      expect(parts.some((part) => part.type === 'error')).toBe(true)
    })

    it('streams the thinking as reasoning and the answer as text', async () => {
      const model = await realModel(
        createMistralFetch(
          vi.fn(async () => sseResponse(SSE)),
          {}
        ) as unknown as typeof fetch
      )
      const { stream } = await model.doStream({ prompt })
      const parts = await readParts(stream)

      expect(parts.some((part) => part.type === 'error')).toBe(false)
      const join = (type: string) =>
        parts
          .filter((part) => part.type === type)
          .map((part) => part.delta)
          .join('')
      expect(join('reasoning-delta')).toBe('Two plus two.')
      expect(join('text-delta')).toBe('It is 4.')
    })

    it('generates the thinking as reasoning and the answer as text', async () => {
      const model = await realModel(
        createMistralFetch(
          vi.fn(async () => new Response(JSON.stringify(NON_STREAMING))),
          {}
        ) as unknown as typeof fetch
      )
      const { content } = await model.doGenerate({ prompt })
      expect(content).toEqual([
        { type: 'text', text: 'It is 4.' },
        { type: 'reasoning', text: 'Two plus two.' },
      ])
    })
  })
})

describe('ModelFactory fastflowlm provider (change add-fastflowlm-runtime)', () => {
  const fastflowlmProvider = {
    provider: 'fastflowlm',
    base_url: 'http://example.invalid/v1',
    api_key: '',
    settings: [],
    models: [],
    active: true,
  } as unknown as ProviderObject

  const session = {
    pid: 7171,
    port: 4303,
    model_id: 'qwen3-4b',
    api_key: 'fastflowlm-key',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockStartModel.mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        startModel: mockStartModel,
      } as ModelsService,
    })
    ModelFactory.invalidateLocalSessionCache('fastflowlm')
  })

  async function fastflowlmModel(
    route: (command: string, args: Record<string, unknown>) => unknown
  ) {
    mockedInvoke.mockImplementation(async (command, args) =>
      route(command, (args ?? {}) as Record<string, unknown>)
    )
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel('qwen3-4b', fastflowlmProvider, {
      temperature: 0.7,
      top_k: 20,
      repeat_penalty: 1.1,
      n_predict: -1,
      cache_prompt: true,
      reasoning_format: 'deepseek',
    })
    const [modelId, config] = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0] as unknown as [
      string,
      {
        provider: string
        url: (options: { path: string }) => string
        headers: () => Record<string, string>
        fetch: typeof fetch
      },
    ]
    return { modelId, config }
  }

  it('starts the model through the core and talks to its session gateway with the session key', async () => {
    // Resolve the core gateway rather than addressing the NPU process directly.
    const { modelId, config } = await fastflowlmModel((command) =>
      command === 'resolve_local_session' ? session : null
    )

    expect(mockStartModel).toHaveBeenCalledWith(fastflowlmProvider, 'qwen3-4b')
    expect(modelId).toBe('qwen3-4b')
    expect(config.provider).toBe('fastflowlm')
    expect(config.url({ path: '/chat/completions' })).toBe(
      'http://127.0.0.1:4303/v1/chat/completions'
    )
    expect(config.headers().Authorization).toBe('Bearer fastflowlm-key')
  })

  it('forwards AbortSignal to one native stream and cancels without replay', async () => {
    const controller = new AbortController()
    let streamCalls = 0
    const { config } = await fastflowlmModel((command, args) => {
      if (command === 'resolve_local_session') return session
      if (command === 'stream_local_http') {
        streamCalls++
        queueMicrotask(() =>
          (
            args.onChunk as { onmessage: (chunk: { data: string }) => void }
          ).onmessage({ data: 'data: {"choices":[]}\n\n' })
        )
        return new Promise(() => {})
      }
      if (command === 'cancel_local_stream') return null
      return null
    })
    const response = config.fetch('http://127.0.0.1:4303/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        model: 'qwen3-4b',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      }),
    })
    expect((await response).status).toBe(200)
    controller.abort()
    controller.abort()
    expect(streamCalls).toBe(1)
    expect(
      mockedInvoke.mock.calls.filter(
        ([command]) => command === 'cancel_local_stream'
      )
    ).toHaveLength(1)
  })

  it('fails with the provider named when the core serves no session after the start', async () => {
    mockedInvoke.mockResolvedValue(null)

    await expect(
      ModelFactory.createModel('qwen3-4b', fastflowlmProvider)
    ).rejects.toThrow('No running FastFlowLM session found for model: qwen3-4b')
  })
})

describe('ModelFactory Strata provider', () => {
  it('retargets chat to the current core gateway, forwards tool results and cancels its stream', async () => {
    vi.clearAllMocks()
    seedServiceHub({ models: { startModel: mockStartModel } as ModelsService })
    const provider = {
      provider: 'strata',
      base_url: 'http://example.invalid/v1',
      api_key: '',
      settings: [],
      models: [],
      active: true,
    } as unknown as ProviderObject
    const modelId = 'iq3-xxs-dflash2'
    const first = { pid: 101, port: 4303, model_id: modelId, api_key: 'first' }
    const second = { ...first, port: 4304, api_key: 'next' }
    let current = first
    mockedInvoke.mockImplementation(async (command, args) => {
      if (command === 'resolve_local_session') return current
      if (command === 'stream_local_http') {
        if (String(args?.body).includes('response_format')) {
          throw 'HTTP 400: {"error":{"message":"Strata cannot combine JSON output with tools."}}'
        }
        queueMicrotask(() =>
          (
            args?.onChunk as { onmessage: (chunk: { data: string }) => void }
          ).onmessage({ data: 'data: {"choices":[]}\n\n' })
        )
        return new Promise(() => {})
      }
      return undefined
    })
    const { OpenAICompatibleChatLanguageModel } = await import(
      '@ai-sdk/openai-compatible'
    )
    await ModelFactory.createModel(modelId, provider)
    expect(mockStartModel).toHaveBeenCalledWith(provider, modelId)
    const config = vi.mocked(OpenAICompatibleChatLanguageModel).mock
      .calls[0]?.[1] as {
      provider: string
      url: (args: { path: string }) => string
      fetch: typeof fetch
    }
    expect(config.provider).toBe('strata')
    current = second
    const controller = new AbortController()
    const messages = [{ role: 'tool', tool_call_id: 'tool-1', content: 'done' }]
    const response = await config.fetch(
      config.url({ path: '/chat/completions' }),
      {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ model: modelId, messages, stream: true }),
      }
    )
    expect(response.status).toBe(200)
    controller.abort()
    expect(mockedInvoke).toHaveBeenCalledWith('resolve_local_session', {
      provider: 'strata',
      modelId,
    })
    const streamCall = mockedInvoke.mock.calls.find(
      ([command]) => command === 'stream_local_http'
    )
    expect(JSON.stringify(streamCall?.[1])).toContain('4304')
    expect(JSON.stringify(streamCall?.[1])).toContain('Bearer next')
    expect(JSON.stringify(streamCall?.[1])).toContain('tool-1')
    expect(mockedInvoke).toHaveBeenCalledWith(
      'cancel_local_stream',
      expect.anything()
    )

    const refused = await config.fetch(
      config.url({ path: '/chat/completions' }),
      {
        method: 'POST',
        body: JSON.stringify({
          model: modelId,
          messages,
          response_format: { type: 'json_object' },
        }),
      }
    )
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain(
      'cannot combine JSON output with tools'
    )
  })
})
