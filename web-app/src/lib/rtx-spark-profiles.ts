export type SparkValues = Record<string, string | boolean>
export interface SparkProfile {
  bucket: 0 | 48 | 64 | 128
  id: string
  recipe: string
  repo: string
  weights: string[]
  mmproj: string
  flags: SparkValues
}

// NVIDIA/local-ai-inference-recipes v0.77 (2897ff7), RTX Spark Windows.
export const sparkProfiles: SparkProfile[] = [
  {
    id: 'AtomicChat/Qwen3.8-27B-AD-IQ4_XS',
    bucket: 48,
    recipe:
      'qwen/qwen3.8-27b/rtx-spark/windows/llama-cpp/24gb/iq4-xs/vision-dflash',
    repo: 'AtomicChat/Qwen3.8-27B-GGUF',
    weights: ['Qwen3.8-27B-AD-IQ4_XS.gguf'],
    mmproj: 'mmproj-Qwen3.8-27B-F16.gguf',
    flags: {
      '--batch-size': '4096',
      '--ubatch-size': '512',
      '--ctx-size': '105472',
      '--parallel': '1',
      '-ngl': '999',
      '--spec-type': 'draft-dflash',
      '--spec-draft-n-max': '7',
      '--spec-draft-model': '{draft}',
      '--spec-draft-backend-sampling': true,
      '--temp': '1.0',
      '--top-p': '0.95',
      '--top-k': '20',
      '--min-p': '0.0',
      '--presence-penalty': '0.0',
      '--repeat-penalty': '1.0',
    },
  },
  {
    id: 'AtomicChat/Qwen3.8-27B-AD-Q4_K_M',
    bucket: 64,
    recipe:
      'qwen/qwen3.8-27b/rtx-spark/windows/llama-cpp/28gb/q4-k-m/vision-dflash',
    repo: 'AtomicChat/Qwen3.8-27B-GGUF',
    weights: ['Qwen3.8-27B-AD-Q4_K_M.gguf'],
    mmproj: 'mmproj-Qwen3.8-27B-F16.gguf',
    flags: {
      '--batch-size': '4096',
      '--ubatch-size': '512',
      '--ctx-size': '138240',
      '--parallel': '1',
      '-ngl': '999',
      '--spec-type': 'draft-dflash',
      '--spec-draft-n-max': '7',
      '--spec-draft-model': '{draft}',
      '--spec-draft-backend-sampling': true,
      '--temp': '1.0',
      '--top-p': '0.95',
      '--top-k': '20',
      '--min-p': '0.0',
      '--presence-penalty': '0.0',
      '--repeat-penalty': '1.0',
    },
  },
  {
    id: 'AtomicChat/Qwen3.8-Flash-Next-AD-3.84bpw-IQ4_XS-M64',
    bucket: 128,
    recipe:
      'qwen/qwen3.8-flash-next/rtx-spark/windows/llama-cpp/78gb/iq4-xs/vision-mtp',
    repo: 'AtomicChat/Qwen3.8-Flash-Next-GGUF',
    weights: [
      'Qwen3.8-Flash-Next-AD-3.84bpw-IQ4_XS-M64-00001-of-00003.gguf',
      'Qwen3.8-Flash-Next-AD-3.84bpw-IQ4_XS-M64-00002-of-00003.gguf',
      'Qwen3.8-Flash-Next-AD-3.84bpw-IQ4_XS-M64-00003-of-00003.gguf',
    ],
    mmproj: 'mmproj-Qwen3.8-Flash-Next-BF16.gguf',
    flags: {
      '--batch-size': '2048',
      '--ubatch-size': '512',
      '--ctx-size': '262144',
      '--parallel': '1',
      '-fa': 'on',
      '-lzm': 'on',
      '--temp': '1.0',
      '--top-p': '0.95',
      '--top-k': '20',
      '--min-p': '0.0',
      '--presence-penalty': '0.0',
      '--repeat-penalty': '1.0',
      '--spec-type': 'draft-mtp',
      '--spec-draft-n-max': '3',
      '--spec-draft-model': '{draft}',
    },
  },
  {
    id: 'AtomicChat/NVIDIA-Nemotron-3.5-Bolt-E4B-Q8_0',
    bucket: 0,
    recipe: 'nvidia/nemotron-bolt-e4b/rtx-spark/windows/llama-cpp/q8-k-xl',
    repo: 'AtomicChat/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF',
    weights: ['NVIDIA-Nemotron-3.5-Bolt-E4B-Q8_0.gguf'],
    mmproj: 'mmproj-NVIDIA-Nemotron-3.5-Bolt-E4B-F16.gguf',
    flags: {
      '-ngl': '999',
      '--ctx-size': '65536',
      '--batch-size': '1024',
      '--ubatch-size': '512',
      '-fa': 'on',
      '--parallel': '1',
      '--spec-type': 'draft-dflash',
      '--spec-draft-n-max': '7',
      '--spec-draft-model': '{draft}',
      '--chat-template-kwargs': '{"enable_thinking":true}',
      '--spec-draft-backend-sampling': true,
      '--fit': 'off',
      '--spec-draft-ngl': '999',
    },
  },
]
