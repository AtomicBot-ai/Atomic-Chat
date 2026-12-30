import { describe, it, expect, vi } from 'vitest'
import {
  getProviderLogo,
  getProviderTitle,
  isLlamacppProvider,
  getReadableLanguageName,
  toGigabytes,
  formatMegaBytes,
  formatDuration,
  getModelDisplayName,
  basenameNoExt,
  withTimeout,
  OPERATION_TIMED_OUT_CODE,
} from '../utils'
import { isMonochromeFamilyLogo } from '../model-logo'

describe('getProviderLogo', () => {
  it('returns correct logo paths for known providers', () => {
    expect(getProviderLogo('llamacpp')).toBe(
      '/images/model-provider/llamacpp.svg'
    )
    expect(getProviderLogo('anthropic')).toBe(
      '/images/model-provider/anthropic.svg'
    )
    expect(getProviderLogo('openai')).toBe('/images/model-provider/openai.svg')
    expect(getProviderLogo('strata')).toBe('/images/model-provider/strata.svg')
    expect(getProviderLogo('gemini')).toBe('/images/model-provider/gemini.svg')
    expect(getProviderLogo('edenai')).toBe(
      '/images/model-provider/edenai.svg'
    )
    expect(getProviderLogo('cheaperinference')).toBe(
      '/images/model-provider/cheaperinference.svg'
    )
    expect(getProviderLogo('nvidia')).toBe('/images/model-provider/nvidia.svg')
    expect(getProviderLogo('aimlapi')).toBe(
      '/images/model-provider/aimlapi.svg'
    )
  })

  it('marks TensorRT-LLM with the NVIDIA logo', () => {
    expect(getProviderLogo('tensorrt-llm')).toBe(
      '/images/model-provider/nvidia.svg'
    )
  })

  it('marks vLLM with its own mark', () => {
    expect(getProviderLogo('vllm')).toBe('/images/model-provider/vllm.svg')
  })

  it('marks SGLang with its own monogram', () => {
    expect(getProviderLogo('sglang')).toBe('/images/model-provider/sglang.svg')
    expect(getProviderLogo('foundry-local')).toBe('/images/model-provider/foundry-local.svg')
    expect(getProviderLogo('litert-lm')).toBe('/images/model-provider/litert-lm.svg')
    expect(getProviderLogo('geniex')).toBe('/images/model-provider/geniex.svg')
  })

  it('marks PrismML with its own mark, the one its Bonsai models carry in the Hub', () => {
    expect(getProviderLogo('atomic-prism')).toBe(
      '/images/model-provider/prism-ml.webp'
    )
    expect(isMonochromeFamilyLogo(getProviderLogo('atomic-prism')!)).toBe(true)
  })

  it('returns undefined for unknown providers', () => {
    expect(getProviderLogo('unknown')).toBeUndefined()
    expect(getProviderLogo('')).toBeUndefined()
  })
})

describe('isLlamacppProvider', () => {
  it('counts tokens for every llama.cpp engine the app starts', () => {
    expect(isLlamacppProvider('llamacpp')).toBe(true)
    expect(isLlamacppProvider('llamacpp-upstream')).toBe(true)
    expect(isLlamacppProvider('atomic-prism')).toBe(true)
  })

  it('leaves the other engines and the cloud out', () => {
    expect(isLlamacppProvider('mlx')).toBe(false)
    expect(isLlamacppProvider('tensorrt-llm')).toBe(false)
    expect(isLlamacppProvider('llamacpp-server')).toBe(false)
    expect(isLlamacppProvider('openai')).toBe(false)
  })
})

describe('getProviderTitle', () => {
  it('returns formatted titles for special providers', () => {
    expect(getProviderTitle('llamacpp')).toBe('llama.cpp turboquant')
    expect(getProviderTitle('openai')).toBe('OpenAI')
    expect(getProviderTitle('openrouter')).toBe('OpenRouter')
    expect(getProviderTitle('orcarouter')).toBe('OrcaRouter')
    expect(getProviderTitle('gemini')).toBe('Gemini')
    expect(getProviderTitle('nvidia')).toBe('NVIDIA NIM')
    expect(getProviderTitle('aimlapi')).toBe('AI/ML API')
    expect(getProviderTitle('tensorrt-llm')).toBe('TensorRT-LLM')
    expect(getProviderTitle('vllm')).toBe('vLLM')
    expect(getProviderTitle('sglang')).toBe('SGLang')
    expect(getProviderTitle('foundry-local')).toBe('Foundry Local')
    expect(getProviderTitle('litert-lm')).toBe('LiteRT-LM')
    expect(getProviderTitle('geniex')).toBe('GenieX')
    expect(getProviderTitle('edenai')).toBe('Eden AI')
    expect(getProviderTitle('cheaperinference')).toBe('Cheaper Inference')
    expect(getProviderTitle('automatic1111')).toBe('Automatic1111 / Forge')
    expect(getProviderTitle('sdcpp-server')).toBe('stable-diffusion.cpp server')
  })

  it('capitalizes first letter for unknown providers', () => {
    expect(getProviderTitle('anthropic')).toBe('Anthropic')
    expect(getProviderTitle('mistral')).toBe('Mistral')
    expect(getProviderTitle('test')).toBe('Test')
  })

  it('handles empty strings', () => {
    expect(getProviderTitle('')).toBe('')
  })
})

describe('getReadableLanguageName', () => {
  it('returns full language names for known languages', () => {
    expect(getReadableLanguageName('js')).toBe('JavaScript')
    expect(getReadableLanguageName('ts')).toBe('TypeScript')
    expect(getReadableLanguageName('jsx')).toBe('React JSX')
    expect(getReadableLanguageName('py')).toBe('Python')
    expect(getReadableLanguageName('cpp')).toBe('C++')
    expect(getReadableLanguageName('yml')).toBe('YAML')
  })

  it('capitalizes first letter for unknown languages', () => {
    expect(getReadableLanguageName('rust')).toBe('Rust')
    expect(getReadableLanguageName('unknown')).toBe('Unknown')
    expect(getReadableLanguageName('test')).toBe('Test')
  })

  it('handles empty strings', () => {
    expect(getReadableLanguageName('')).toBe('')
  })
})

describe('toGigabytes', () => {
  it('returns empty string for falsy inputs', () => {
    expect(toGigabytes(0)).toBe('')
    expect(toGigabytes(null as unknown as number)).toBe('')
    expect(toGigabytes(undefined as unknown as number)).toBe('')
  })

  it('formats bytes correctly', () => {
    expect(toGigabytes(500)).toBe('500B')
    expect(toGigabytes(1000)).toBe('1000B')
  })

  it('formats kilobytes correctly', () => {
    expect(toGigabytes(1025)).toBe('1.00KB')
    expect(toGigabytes(2048)).toBe('2.00KB')
    expect(toGigabytes(1536)).toBe('1.50KB')
  })

  it('formats exactly 1024 bytes as bytes', () => {
    expect(toGigabytes(1024)).toBe('1024B')
  })

  it('formats megabytes correctly', () => {
    expect(toGigabytes(1024 ** 2 + 1)).toBe('1.00MB')
    expect(toGigabytes(1024 ** 2 * 2.5)).toBe('2.50MB')
  })

  it('formats exactly 1024^2 bytes as KB', () => {
    expect(toGigabytes(1024 ** 2)).toBe('1024.00KB')
  })

  it('formats gigabytes correctly', () => {
    expect(toGigabytes(1024 ** 3 + 1)).toBe('1.00GB')
    expect(toGigabytes(1024 ** 3 * 1.5)).toBe('1.50GB')
  })

  it('formats exactly 1024^3 bytes as MB', () => {
    expect(toGigabytes(1024 ** 3)).toBe('1024.00MB')
  })

  it('respects hideUnit option', () => {
    expect(toGigabytes(1025, { hideUnit: true })).toBe('1.00')
    expect(toGigabytes(1024 ** 2 + 1, { hideUnit: true })).toBe('1.00')
    expect(toGigabytes(500, { hideUnit: true })).toBe('500')
    expect(toGigabytes(1024, { hideUnit: true })).toBe('1024')
  })

  it('respects toFixed option', () => {
    expect(toGigabytes(1536, { toFixed: 1 })).toBe('1.5KB')
    expect(toGigabytes(1536, { toFixed: 3 })).toBe('1.500KB')
    expect(toGigabytes(1024 ** 2 * 1.5, { toFixed: 0 })).toBe('2MB')
  })
})

describe('formatMegaBytes', () => {
  it('formats values less than 1024 MB as GB', () => {
    expect(formatMegaBytes(512)).toBe('0.50 GB')
    expect(formatMegaBytes(1000)).toBe('0.98 GB')
    expect(formatMegaBytes(1023)).toBe('1.00 GB')
  })

  it('formats values 1024*1024 MB and above as TB', () => {
    expect(formatMegaBytes(1024 * 1024)).toBe('1.00 TB')
    expect(formatMegaBytes(1024 * 1024 * 2.5)).toBe('2.50 TB')
  })

  it('formats exactly 1024 MB as GB', () => {
    expect(formatMegaBytes(1024)).toBe('1.00 GB')
  })

  it('handles zero and small values', () => {
    expect(formatMegaBytes(0)).toBe('0.00 GB')
    expect(formatMegaBytes(1)).toBe('0.00 GB')
  })
})

describe('formatDuration', () => {
  it('formats milliseconds when duration is less than 1 second', () => {
    const start = Date.now()
    const end = start + 500
    expect(formatDuration(start, end)).toBe('500ms')
  })

  it('formats seconds when duration is less than 1 minute', () => {
    const start = Date.now()
    const end = start + 30000 // 30 seconds
    expect(formatDuration(start, end)).toBe('30s')
  })

  it('formats minutes and seconds when duration is less than 1 hour', () => {
    const start = Date.now()
    const end = start + 150000 // 2 minutes 30 seconds
    expect(formatDuration(start, end)).toBe('2m 30s')
  })

  it('formats hours, minutes and seconds when duration is less than 1 day', () => {
    const start = Date.now()
    const end = start + 7890000 // 2 hours 11 minutes 30 seconds
    expect(formatDuration(start, end)).toBe('2h 11m 30s')
  })

  it('formats days, hours, minutes and seconds for longer durations', () => {
    const start = Date.now()
    const end = start + 180000000 // 2 days 2 hours
    expect(formatDuration(start, end)).toBe('2d 2h 0m 0s')
  })

  it('uses current time when endTime is not provided', () => {
    vi.useFakeTimers()
    const now = new Date('2023-01-01T12:00:00Z').getTime()
    vi.setSystemTime(now)

    const start = now - 5000 // 5 seconds ago
    expect(formatDuration(start)).toBe('5s')

    vi.useRealTimers()
  })

  it('handles negative durations (future start time)', () => {
    const start = Date.now() + 1000 // 1 second in the future
    const end = Date.now()
    expect(formatDuration(start, end)).toBe(
      'Invalid duration (start time is in the future)'
    )
  })

  it('handles exact time boundaries', () => {
    const start = 0
    expect(formatDuration(start, 1000)).toBe('1s') // exactly 1 second
    expect(formatDuration(start, 60000)).toBe('1m 0s') // exactly 1 minute
    expect(formatDuration(start, 3600000)).toBe('1h 0m 0s') // exactly 1 hour
    expect(formatDuration(start, 86400000)).toBe('1d 0h 0m 0s') // exactly 1 day
  })
})

describe('getModelDisplayName', () => {
  it('returns displayName when it exists', () => {
    const model = {
      id: 'llama-3.2-1b-instruct-q4_k_m.gguf',
      displayName: 'My Custom Model',
    } as Model
    expect(getModelDisplayName(model)).toBe('My Custom Model')
  })

  it('returns model.id when displayName is undefined', () => {
    const model = {
      id: 'llama-3.2-1b-instruct-q4_k_m.gguf',
    } as Model
    expect(getModelDisplayName(model)).toBe('llama-3.2-1b-instruct-q4_k_m.gguf')
  })

  it('returns model.id when displayName is empty string', () => {
    const model = {
      id: 'llama-3.2-1b-instruct-q4_k_m.gguf',
      displayName: '',
    } as Model
    expect(getModelDisplayName(model)).toBe('llama-3.2-1b-instruct-q4_k_m.gguf')
  })

  it('returns model.id when displayName is null', () => {
    const model = {
      id: 'llama-3.2-1b-instruct-q4_k_m.gguf',
      displayName: null as any,
    } as Model
    expect(getModelDisplayName(model)).toBe('llama-3.2-1b-instruct-q4_k_m.gguf')
  })

  it('handles models with complex display names', () => {
    const model = {
      id: 'very-long-model-file-name-with-lots-of-details.gguf',
      displayName: 'Short Name 🤖',
    } as Model
    expect(getModelDisplayName(model)).toBe('Short Name 🤖')
  })

  it('handles models with special characters in displayName', () => {
    const model = {
      id: 'model.gguf',
      displayName: 'Model (Version 2.0) - Fine-tuned',
    } as Model
    expect(getModelDisplayName(model)).toBe('Model (Version 2.0) - Fine-tuned')
  })
})

describe('basenameNoExt', () => {
  it('removes a single extension', () => {
    expect(basenameNoExt('model.gguf')).toBe('model')
  })

  it('removes compound extensions like .tar.gz', () => {
    expect(basenameNoExt('backend.tar.gz')).toBe('backend')
    expect(basenameNoExt('backend.TAR.GZ')).toBe('backend')
  })

  it('removes .zip extension', () => {
    expect(basenameNoExt('backend.zip')).toBe('backend')
  })

  it('returns the name unchanged for files without an extension', () => {
    expect(basenameNoExt('README')).toBe('README')
    expect(basenameNoExt('Makefile')).toBe('Makefile')
  })

  it('handles paths with directory components', () => {
    expect(basenameNoExt('/path/to/model.gguf')).toBe('model')
    expect(basenameNoExt('/path/to/README')).toBe('README')
  })
})

describe('withTimeout', () => {
  it('resolves with the underlying value when it settles before the deadline', async () => {
    const result = await withTimeout(
      Promise.resolve('done'),
      1000,
      'should not time out'
    )
    expect(result).toBe('done')
  })

  it('rejects with the underlying error when it settles before the deadline', async () => {
    await expect(
      withTimeout(
        Promise.reject(new Error('boom')),
        1000,
        'should not time out'
      )
    ).rejects.toThrow('boom')
  })

  it('rejects with a timeout error carrying OPERATION_TIMED_OUT_CODE when the promise never settles in time', async () => {
    vi.useFakeTimers()
    try {
      const neverSettles = new Promise<never>(() => {})
      const race = withTimeout(neverSettles, 5000, 'timed out waiting')
      const assertion = expect(race).rejects.toMatchObject({
        message: 'timed out waiting',
        code: OPERATION_TIMED_OUT_CODE,
      })
      await vi.advanceTimersByTimeAsync(5000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })
})
