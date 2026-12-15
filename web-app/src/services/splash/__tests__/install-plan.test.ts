import { expect, it } from 'vitest'
import type { SplashCatalogCollection } from '@atomic-chat/core/contracts'
import { findInstalledSplashWeight, splashInstallPlan } from '../install-plan'

const pin = { size: 15, sha256: 'a'.repeat(64) }
const revision = 'b'.repeat(40)
const collection: SplashCatalogCollection = {
  header: { schema_version: 1, splash_version: '1.8.0' },
  sources: {
    model: {
      repo: 'owner/Qwen4-GGUF',
      revision,
      access: 'public',
      files: { 'assets/weight.gguf': pin, 'vision/mmproj.gguf': pin },
    },
    draft: {
      repo: 'incoai/Qwen4-35B-A3B-DFlash2',
      revision,
      access: 'gated-auto',
      files: { 'model.safetensors': pin, 'config.json': pin },
    },
  },
  profiles: [
    {
      id: 'qwen4-q4',
      family: 'Qwen4-35B-A3B',
      format: 'gguf',
      quant: 'Q4_K_M',
      recommended: true,
      card: { model: 'qwen4' },
      target: {
        source: 'model',
        files: [
          {
            role: 'weight',
            path: 'assets/weight.gguf',
            install_path: 'weight.gguf',
          },
        ],
      },
      vision: {
        files: [
          {
            role: 'projector',
            path: 'vision/mmproj.gguf',
            install_path: 'mmproj.gguf',
          },
        ],
      },
      draft: {
        source: 'draft',
        files: [
          { role: 'weight', path: 'model.safetensors' },
          { role: 'config', path: 'config.json' },
        ],
      },
    },
  ],
}

it('keeps remote pins separate from stable generation paths', () => {
  const plan = splashInstallPlan(collection, {
    profileId: 'qwen4-q4',
    vision: true,
  })
  expect(plan.descriptor).toMatchObject({
    owner: { provider: 'llamacpp-upstream' },
    profile_id: 'qwen4-q4',
    language_only: false,
  })
  expect(plan.files[0]).toEqual({
    ...pin,
    group: 'target',
    role: 'weight',
    relative_path: 'weight.gguf',
    source: { repo: 'owner/Qwen4-GGUF', revision, path: 'assets/weight.gguf', public: true },
  })
  expect(plan.files[1].source?.public).toBeUndefined()
  expect(plan.files.map(({ group }) => group)).toEqual([
    'target',
    'draft',
    'draft',
    'vision',
  ])
  expect(
    splashInstallPlan(collection, { profileId: 'qwen4-q4', vision: false })
      .files
  ).toHaveLength(3)
})

it('preserves local imports as separate external owners and pins only missing files to HTTP', () => {
  const plan = splashInstallPlan(collection, {
    profileId: 'qwen4-q4',
    vision: true,
    localTarget: { id: 'selected-folder', path: '/models/import' },
  })
  expect(plan.descriptor.owner).toMatchObject({
    provider: 'external',
    model_id: 'selected-folder',
  })
  expect(plan.files[0]).toMatchObject({
    local_path: '/models/import/assets/weight.gguf',
  })
  expect(plan.files[0]).not.toHaveProperty('source')
  expect(plan.files[1].source?.repo).toBe('incoai/Qwen4-35B-A3B-DFlash2')
})

it('reuses the exact registered GGUF and requests only the pinned draft', () => {
  const model = {
    model_name: 'owner/Qwen4-GGUF', developer: 'owner', description: '', downloads: 0,
    is_mlx: false,
    quants: [{
      model_id: 'downloaded-q4',
      path: 'https://huggingface.co/owner/Qwen4-GGUF/resolve/main/assets/weight.gguf',
      file_size: '15 B',
    }],
  }
  const providers = [{
    provider: 'llamacpp-upstream',
    models: [{ id: 'downloaded-q4', path: '/models/downloaded-q4/weight.gguf' }],
  }] as ModelProvider[]
  const registeredTarget = findInstalledSplashWeight(
    collection, collection.profiles[0], model, providers
  )
  expect(registeredTarget?.owner).toEqual({
    provider: 'llamacpp-upstream',
    model_id: 'downloaded-q4',
    variant_id: 'qwen4-q4',
  })
  const plan = splashInstallPlan(collection, {
    profileId: 'qwen4-q4', vision: false, registeredTarget,
  })
  expect(plan.files[0]).toMatchObject({ local_path: '/models/downloaded-q4/weight.gguf' })
  expect(plan.files.filter(({ source }) => source).map(({ group }) => group)).toEqual(['draft', 'draft'])
  expect(findInstalledSplashWeight(collection, collection.profiles[0], {
    ...model, quants: [{ ...model.quants[0], path: 'https://huggingface.co/owner/Other/resolve/main/assets/weight.gguf' }],
  }, providers)).toBeUndefined()
})
