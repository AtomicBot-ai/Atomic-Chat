import { describe, expect, it } from 'vitest'
import { defaultAssistant } from '@/hooks/useAssistant'
import { modelSamplingParams } from '../model-sampling'

import {
  shouldSuppressToolsForUpstreamDflash,
  withUpstreamDflashReasoningOverride,
  withUpstreamDflashSampling,
} from '../custom-chat-transport'

function setting(key: string, value: boolean): ProviderSetting {
  return {
    key,
    title: key,
    description: '',
    controller_type: 'checkbox',
    controller_props: { value },
  }
}

describe('shouldSuppressToolsForUpstreamDflash', () => {
  it('suppresses tools for upstream llama.cpp when DFlash is enabled', () => {
    expect(
      shouldSuppressToolsForUpstreamDflash('llamacpp-upstream', [
        setting('dflash', true),
      ])
    ).toBe(true)
  })

  it('keeps tools enabled when upstream DFlash is disabled', () => {
    expect(
      shouldSuppressToolsForUpstreamDflash('llamacpp-upstream', [
        setting('dflash', false),
      ])
    ).toBe(false)
  })

  it('does not suppress tools for other providers', () => {
    expect(
      shouldSuppressToolsForUpstreamDflash('llamacpp', [
        setting('dflash', true),
      ])
    ).toBe(false)
  })
})

describe('atomic-engine DFlash2 sampling', () => {
  const nano = 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-MXFP4_MOE'
  const muse = 'AtomicChat/Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS'
  const params = { ...defaultAssistant.parameters }

  it.each([{ top_p: 0.3 }, { top_k: 0 }, { min_p: 0.05 }])(
    'preserves a legacy probability filter %o without forcing greedy',
    (filter) => {
      const tuned = { ...params, ...filter }
      for (const id of [nano, muse]) {
        expect(
          modelSamplingParams('atomic-engine', id, [], { params: tuned, overridden: false })
        ).toEqual(tuned)
      }
    }
  )

  it('neutralizes saved zero repeat penalties only for Nano and Muse without editing the assistant', () => {
    for (const key of ['repeat_penalty', 'repetition_penalty']) {
      for (const zero of [0, '0.0']) {
        const saved = { ...params, [key]: zero }
        for (const id of [nano, muse]) {
          for (const overridden of [false, true]) {
            expect(
              modelSamplingParams('atomic-engine', id, [], { params: saved, overridden })
            ).toEqual({ ...params, [key]: 1 })
          }
        }
        const sampling = { params: saved, overridden: false }
        expect(modelSamplingParams('mlx', nano, [], sampling)).toEqual(saved)
        expect(modelSamplingParams('atomic-engine', 'Qwen4', [], sampling)).toEqual(saved)
        expect(saved[key]).toBe(zero)
      }
    }
  })

  it('uses greedy defaults without a repeat penalty on the exact Nano and Muse profiles', () => {
    for (const id of [
      nano,
      nano + '/' + nano.split('/')[1],
      muse,
      muse.replace('1.5', '1_5'),
      'AtomicChat/Muse-Glimmer-1_5-30B-IQ4_XS',
      'NemoChonk-Nano-95B-A7B-Preview-Q4_K_M',
    ]) {
      expect(modelSamplingParams('atomic-engine', id, [], { params, overridden: false }))
        .toEqual({ ...params, temperature: 0, repeat_penalty: 1 })
    }
    expect(params.temperature).toBe(0.7)
  })

  it('preserves explicit and legacy sampling choices and other models', () => {
    const defaults = { params, overridden: false }
    const tuned = { ...params, temperature: 0.4 }
    const penalized = { ...params, repeat_penalty: 1.3 }
    expect(modelSamplingParams('atomic-engine', muse, [], { ...defaults, params: penalized })).toEqual(penalized)
    expect(modelSamplingParams('atomic-engine', nano, [], { params, overridden: true })).toEqual(params)
    expect(modelSamplingParams('atomic-engine', muse, [], { ...defaults, params: tuned })).toEqual(tuned)
    expect(modelSamplingParams('llamacpp-upstream', nano, [], defaults)).toEqual(params)
    for (const id of [
      nano + '-copy',
      muse.replace('AtomicChat/', 'AnotherOrg/'),
      'AtomicChat/Muse-Glimmer-1.5-30B-Q8_0',
      'AtomicChat/Qwen4-35B-A3B-AD-IQ2_XS',
      'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ2_XS',
    ]) {
      expect(modelSamplingParams('atomic-engine', id, [], defaults)).toEqual(params)
    }
  })
})

describe('withUpstreamDflashSampling', () => {
  it('forces greedy sampling for upstream DFlash requests', () => {
    const params = { temperature: 0.7, top_p: 0.8 }

    expect(
      withUpstreamDflashSampling(
        'llamacpp-upstream',
        [setting('dflash', true)],
        params
      )
    ).toEqual({
      temperature: 0,
      top_k: 1,
      top_p: 0.8,
      repeat_penalty: 1,
      presence_penalty: 0,
      frequency_penalty: 0,
    })
    expect(params).toEqual({ temperature: 0.7, top_p: 0.8 })
  })

  it('preserves sampling when DFlash is disabled', () => {
    const params = { temperature: 0.7 }

    expect(
      withUpstreamDflashSampling(
        'llamacpp-upstream',
        [setting('dflash', false)],
        params
      )
    ).toBe(params)
  })

  it('preserves sampling for other providers', () => {
    const params = { temperature: 0.7 }

    expect(
      withUpstreamDflashSampling(
        'llamacpp',
        [setting('dflash', true)],
        params
      )
    ).toBe(params)
  })
})

describe('withUpstreamDflashReasoningOverride', () => {
  it('disables thinking for upstream DFlash requests', () => {
    const override = {
      chat_template_kwargs: { custom_flag: true, enable_thinking: true },
      reasoning_budget_tokens: 4096,
    }

    expect(
      withUpstreamDflashReasoningOverride(
        'llamacpp-upstream',
        [setting('dflash', true)],
        override
      )
    ).toEqual({
      chat_template_kwargs: {
        custom_flag: true,
        enable_thinking: false,
      },
      reasoning_budget_tokens: 0,
    })
    expect(override).toEqual({
      chat_template_kwargs: { custom_flag: true, enable_thinking: true },
      reasoning_budget_tokens: 4096,
    })
  })

  it('preserves reasoning settings when DFlash is disabled', () => {
    const override = { reasoning_budget_tokens: 4096 }

    expect(
      withUpstreamDflashReasoningOverride(
        'llamacpp-upstream',
        [setting('dflash', false)],
        override
      )
    ).toBe(override)
  })
})
