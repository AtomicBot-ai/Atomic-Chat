import { createHash } from 'node:crypto'
import { describe, it, expect, vi } from 'vitest'
import { unifiedChatModels } from '@/services/models/hf-catalog'
import { atomicModelCatalogBaseline, prepareAtomicDownload } from '@janhq/core'
import { sparkProfiles } from '../rtx-spark-profiles'
import {
  sparkMemory,
  sparkOffers,
  installedSparkProfile,
  sparkSampling,
} from '../rtx-spark'
import {
  sparkFiles,
  sparkDownload,
  sparkCard,
  verifySparkPlan,
} from '../rtx-spark-download'
import { describeHardware } from '../hardware-tier'
import { useHardware } from '@/hooks/useHardware'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  modelSamplingParams,
  shouldSuppressToolsForUpstreamDflash,
} from '../model-sampling'
import { readModelCtxLen, readAutoIncreaseCtx } from '../context-size'

const hw = {
  os_type: 'windows',
  cpu: { arch: 'aarch64' },
  total_memory: 65536,
  gpus: [{ vulkan_info: { vendor_id: 0x10de } }],
}
const provider = 'llamacpp-upstream'
// SHA-256 of ordered [URL, size, SHA-256] rows from NVIDIA project input v0.77.
const manifests = [
  'fdfafe6277a00a6433558e09247fec136fd5632ace656241e1cf843d163d5c98',
  '26554164e9cef2bd9c23495f39c6b866469100ac6626c2594a6946597c9acee9',
  '711f1954096d3eab2d187f264608e43bfcaf70ebf983cfc57b5a0249c454bc26',
  '25128bf648077c5ec797b18c561f2471f3a08db8da3cefe0d6628680085960ac',
]
describe('RTX Spark', () => {
  const n1x = {
    os_type: 'windows' as const,
    cpu: {
      arch: 'arm64',
      name: 'NVIDIA RTX Spark N1X (6144-core GPU, 20-core CPU)',
    },
    total_memory: 32955,
    gpus: [
      { name: 'NVIDIA NPU', vendor: 'NVIDIA', total_memory: 0 },
      {
        name: 'NVIDIA RTX Spark N1X (6144-core Blackwell RTX GPU)',
        total_memory: 31232,
      },
    ],
  }

  it('recognizes split N1X memory and prioritizes installed capacity over GPU and OS sizes', () => {
    for (const [device, memory] of [
      [n1x, 64],
      [{ ...n1x, installed_memory: 65536, gpus: [] }, 64],
      [{ ...n1x, cpu: { arch: 'aarch64' }, installed_memory: 49152 }, 48],
      [{ ...n1x, installed_memory: 131072 }, 128],
      [{ ...n1x, total_memory: 0, gpus: [] }, 48],
      [{ ...n1x, gpus: [{ name: 'RTX Spark', total_memory: 80000 }] }, 128],
    ] satisfies Array<[Parameters<typeof sparkMemory>[0], number]>) {
      expect(describeHardware(device)?.sparkMemory).toBe(memory)
    }
  })

  it('never applies the Spark carveout to other platforms or named non-Spark cards', () => {
    for (const device of [
      { ...n1x, os_type: 'macos' as const },
      { ...n1x, os_type: 'linux' as const },
      { ...n1x, cpu: { arch: 'x86_64' } },
      {
        ...n1x,
        cpu: { arch: 'arm64', name: 'Snapdragon' },
        total_memory: 65536,
        gpus: [
          {
            name: 'NVIDIA GeForce RTX 4090',
            vendor: 'NVIDIA',
            total_memory: 24576,
          },
        ],
      },
    ]) {
      expect(sparkMemory(device)).toBeUndefined()
    }
  })

  it('keeps Bolt out of standard recommendations and general onboarding sources', () => {
    const catalog = atomicModelCatalogBaseline()
    const bolt = sparkProfiles.find((p) => p.bucket === 0)!
    expect(JSON.stringify(catalog.collections.recommended)).not.toContain(
      bolt.repo
    )
    expect(
      unifiedChatModels(catalog).some((m) => m.model_name === bolt.repo)
    ).toBe(false)
    expect(sparkOffers(64)[1]).toBe(bolt)
  })

  it('sparkMemory and sparkOffers follow actual MiB boundaries', () => {
    for (const [ram, memory] of [
      [40959, undefined],
      [40960, 48],
      [57343, 48],
      [57344, 64],
      [98303, 64],
      [98304, 128],
    ] as const) {
      const device = { ...hw, total_memory: ram }
      expect(describeHardware(device)?.sparkMemory).toBe(memory)
      if (memory)
        expect(sparkOffers(memory).map((p) => p.bucket)).toEqual([memory, 0])
    }
    for (const delta of [
      { os_type: 'macos' },
      { os_type: 'linux' },
      { cpu: { arch: 'x86_64' } },
      { gpus: [{ vendor: 'Qualcomm' }] },
      { gpus: [] },
    ])
      expect(sparkMemory({ ...hw, ...delta })).toBeUndefined()
    expect(
      sparkMemory({
        ...hw,
        cpu: { arch: 'arm64' },
        gpus: [{ nvidia_info: { index: 0 } }],
      })
    ).toBe(64)
  })
  for (const [index, p] of sparkProfiles.entries()) {
    it(
      'sparkCard and sparkFiles match the entire pinned manifest for ' +
        p.recipe,
      async () => {
        const card = sparkCard(p)
        const files = sparkFiles(p)
        expect(
          createHash('sha256')
            .update(JSON.stringify(files.map((f) => [f.url, f.size, f.sha256])))
            .digest('hex')
        ).toBe(manifests[index])
        const expected = sparkDownload(
          p.bucket || 64,
          provider,
          p.id,
          card.quants![0].path,
          card.mmproj_models![0].path
        )
        expect(expected?.recipe).toEqual(p.recipe)
        const request = vi.fn()
        const plan = await prepareAtomicDownload(files, { fetch: request })
        expect(request).not.toHaveBeenCalled()
        expect(() => verifySparkPlan(expected, plan.files)).not.toThrow()
        expect(() =>
          verifySparkPlan(expected, plan.files.slice(0, -1))
        ).toThrow()
        plan.files[0].sha256 = '0'.repeat(64)
        expect(() => verifySparkPlan(expected, plan.files)).toThrow()
        expect(
          sparkDownload(
            64,
            provider,
            p.id,
            'different',
            card.mmproj_models![0].path
          )
        ).toBeUndefined()
        expect(
          installedSparkProfile(p.bucket || 64, provider, { id: p.id })
        ).toBeUndefined()
      }
    )
  }
  it('sparkSampling uses just the recipe and explicit edits, even under global DFlash', () => {
    useHardware.setState({ hardwareData: hw } as never)
    for (const p of sparkOffers(64)) {
      const model = {
        id: p.id,
        rtxSparkRecipe: p.recipe,
        sparkOverrides: { '--ctx-size': '8192', '--temp': '0.4' },
      }
      useModelProvider.setState({
        providers: [{ provider, models: [model] }],
        selectedModel: model,
      } as never)
      const settings = [
        { key: 'dflash', controller_props: { value: true } },
      ] as ProviderSetting[]
      expect(
        shouldSuppressToolsForUpstreamDflash(provider, settings, p.id)
      ).toBe(false)
      expect(readAutoIncreaseCtx(model)).toBe(false)
      expect(readModelCtxLen(model)).toBe(8192)
      const sample = modelSamplingParams(provider, p.id, settings, {
        params: { temperature: 0, top_k: 1 },
        overridden: true,
      } as never)
      expect(sample).toEqual({ ...sparkSampling(p), temperature: 0.4 })
      if (!p.bucket) expect(sparkSampling(p)).toEqual({})
      else
        expect(sparkSampling(p)).toEqual({
          temperature: 1,
          top_p: 0.95,
          top_k: 20,
          min_p: 0,
          presence_penalty: 0,
          repeat_penalty: 1,
        })
    }
  })
})
