import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { SplashCatalogCollection } from '@atomic-chat/core/contracts'
import type { HuggingFaceRepo } from '@/services/models/types'
import { inspectLocalSplashWeights, inspectSplashSnapshot, snapshotChoices } from '../snapshot'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@/services/diffusion/transfer', () => ({ downloadProxyConfig: () => undefined }))

const revision = 'a'.repeat(40)
const shard = (index: number) => ({
  rfilename: `weights/Q4_K_M-0000${index}-of-00002.gguf`,
  lfs: { size: 2000, sha256: String(index).repeat(64), pointerSize: 130 },
})
const repo: HuggingFaceRepo = {
  id: 'owner/fork', modelId: 'owner/fork', author: 'owner', sha: revision,
  downloads: 0, likes: 0, tags: [], createdAt: '', last_modified: '',
  gated: false, private: false, disabled: false, siblings: [shard(2), shard(1)],
}
const pinned = (path: string) => `https://huggingface.co/owner/fork/resolve/${revision}/${path}`
const url = pinned(shard(1).rfilename)
const draft = { source: 'draft', files: [{ path: 'weight', role: 'weight' as const }] }
const catalog: SplashCatalogCollection = {
  header: { schema_version: 1, splash_version: '1.8.0' },
  sources: {
    draft: { repo: 'owner/draft', revision: 'd'.repeat(40), access: 'public',
      files: { weight: { sha256: 'c'.repeat(64), size: 30 } } },
  },
  profiles: [],
}
const inspect = (source = repo, selected = url) =>
  inspectSplashSnapshot(source, selected, draft, 'Qwen4-35B-A3B', catalog)

beforeEach(() => {
  invoke.mockReset()
  invoke.mockImplementation(async (_command, { file }) => ({ source: 'hf-lfs', oid: file.sha256 }))
})

it('pins every split GGUF shard and preserves the published digest origin', async () => {
  const snapshot = await inspect()
  expect(invoke.mock.calls.map(([command, { file }]) => [command, file])).toEqual([1, 2].map((index) => [
    'atomic_splash_probe_snapshot_file', {
      repo: repo.modelId, revision, path: shard(index).rfilename, sha256: shard(index).lfs.sha256,
      size: 2000, kind: 'gguf', git_oid: undefined,
    },
  ]))
  expect(snapshot.plan.descriptor.owner.provider).toBe('splash')
  expect(snapshot.plan.descriptor).not.toHaveProperty('profile_id')
  expect(snapshot.plan.files).toMatchObject([
    { group: 'target', relative_path: shard(1).rfilename, sha256_source: 'hf-lfs', source_oid: '1'.repeat(64) },
    { group: 'target', relative_path: shard(2).rfilename, sha256_source: 'hf-lfs', source_oid: '2'.repeat(64) },
    { group: 'draft', source: { revision: catalog.sources.draft.revision } },
  ])
})

it('rejects a shifted revision or missing GGUF shard before requesting file bytes', async () => {
  await expect(inspect({ ...repo, sha: 'b'.repeat(40) })).rejects.toThrow('Import local files')
  await expect(inspect({ ...repo, siblings: [shard(1)] })).rejects.toThrow('Import local files')
  expect(invoke).not.toHaveBeenCalled()
})

function blob(rfilename: string, value: object) {
  const bytes = Buffer.from(JSON.stringify(value))
  const blobId = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
  return { rfilename, size: bytes.length, blobId, bytes }
}

const config = blob('mlx/config.json', { model_type: 'qwen', quantization: { bits: 4 }, vision_config: { patch_size: 16 } })
const index = blob('mlx/model.safetensors.index.json', {
  weight_map: { a: 'part-a.safetensors', b: 'part-b.safetensors' },
})
const tokenizer = blob('mlx/tokenizer-compat/tokenizer.json', { version: '1' })
const tokenizerConfig = blob('mlx/tokenizer-compat/tokenizer_config.json', { bos_token: '<s>' })
const blobs = [config, index, tokenizer, tokenizerConfig]
const lfsPart = { rfilename: 'mlx/part-a.safetensors', lfs: { size: 4096, sha256: 'a'.repeat(64), pointerSize: 120 } }
// The listing omits a digest. The pinned Hub response supplies the LFS object ID.
const linkedPart = { rfilename: 'mlx/part-b.safetensors', size: 3000, blobId: 'b'.repeat(40) }
const mlx = { ...repo, library_name: 'mlx', siblings: [...blobs, lfsPart, linkedPart] }

function stubCheckpoint(failPath?: string) {
  invoke.mockImplementation(async (_command, { file }) => {
    const local = blobs.find(({ rfilename }) => rfilename === file.path)
    if (local) return {
      source: 'hf-git-blob', oid: local.blobId,
      bytes: (failPath === local.rfilename ? Buffer.alloc(local.bytes.length) : local.bytes).toString('base64'),
    }
    if (file.sha256) return { source: 'hf-lfs', oid: file.sha256 }
    return { source: 'hf-lfs-etag', oid: 'd'.repeat(64) }
  })
}

it('picks the MLX checkpoint and pins index, tokenizer-compat, Git blobs and both LFS proof types', async () => {
  stubCheckpoint()
  const safetensors_files = [lfsPart, linkedPart].map(({ rfilename }) => ({
    model_id: rfilename, path: pinned(rfilename), file_size: '1 KiB',
  }))
  const [choice, duplicate] = snapshotChoices({
    model_name: mlx.modelId, description: '', is_mlx: true, downloads: 0, safetensors_files,
  })
  expect(choice).toMatchObject({ model_id: 'mlx' })
  expect(duplicate).toBeUndefined()
  const snapshot = await inspect(mlx, choice.path)
  expect(snapshot.plan.descriptor).toMatchObject({ format: 'mlx', quant: '4bit', language_only: true })
  expect(snapshot.visionPlan?.descriptor).toMatchObject({ format: 'mlx', language_only: false })
  expect(snapshot.visionPlan?.descriptor.variant_id).not.toBe(snapshot.plan.descriptor.variant_id)
  expect(snapshot.visionPlan?.files).toEqual(snapshot.plan.files)
  expect(snapshot.plan.files).toMatchObject([
    { relative_path: 'config.json', sha256_source: 'hf-git-blob', source_oid: config.blobId,
      sha256: createHash('sha256').update(config.bytes).digest('hex') },
    { relative_path: 'model.safetensors.index.json', role: 'index' },
    { relative_path: 'tokenizer-compat/tokenizer.json', role: 'tokenizer' },
    { relative_path: 'tokenizer-compat/tokenizer_config.json', role: 'tokenizer' },
    { relative_path: 'part-a.safetensors', sha256_source: 'hf-lfs' },
    { relative_path: 'part-b.safetensors', sha256_source: 'hf-lfs-etag', sha256: 'd'.repeat(64) },
    { group: 'draft' },
  ])
  expect(invoke.mock.calls.every(([, { file }]) => file.revision === revision)).toBe(true)
})

it('rejects a same-size Git blob substitution and an incomplete safetensors index before probing weights', async () => {
  stubCheckpoint(config.rfilename)
  await expect(inspect(mlx, pinned(lfsPart.rfilename))).rejects.toThrow('Import local files')
  expect(invoke).toHaveBeenCalledTimes(1)
  invoke.mockClear()
  stubCheckpoint()
  await expect(inspect({ ...mlx, siblings: [...blobs, lfsPart] }, pinned(lfsPart.rfilename)))
    .rejects.toThrow('part-b.safetensors')
  expect(invoke.mock.calls.map(([, { file }]) => file.path)).toEqual([config.rfilename, index.rfilename])
})

it('builds a local import from verified files without contacting the source repository', async () => {
  invoke.mockResolvedValueOnce({
    folder: '/fixture/model',
    files: [1, 2].map((index) => ({
      path: shard(index).rfilename, sha256: shard(index).lfs.sha256, size: 2000,
    })),
  })
  const snapshot = await inspectLocalSplashWeights(url, '/selected', draft, 'Qwen4-35B-A3B', catalog)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('atomic_splash_probe_local_weights', {
    folder: '/selected', first: shard(1).rfilename,
  })
  expect(snapshot.localFolder).toBe('/fixture/model')
  expect(snapshot.plan.descriptor.owner.provider).toBe('external')
  expect(snapshot.plan.files[0]).toMatchObject({ local_path: '/fixture/model/' + shard(1).rfilename })
  expect(snapshot.plan.files[0]).not.toHaveProperty('source')
})

it('assembles a local safetensors checkpoint without contacting Hugging Face', async () => {
  invoke.mockImplementation(async (command, args) => {
    if (command === 'atomic_splash_list_local_checkpoint') return {
      folder: '/fixture/mlx', paths: ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'model.safetensors'],
    }
    if (command === 'atomic_splash_probe_local_checkpoint_file') return {
      path: args.path, size: 30, sha256: 'b'.repeat(64),
      ...(args.path === 'config.json' && { metadata: { quantization: { bits: 4 } } }),
    }
    throw new Error('Remote request from a local import')
  })
  const snapshot = await inspectLocalSplashWeights(pinned('model.safetensors'),
    '/selected', draft, 'Qwen4-35B-A3B', catalog)
  expect(snapshot.plan.descriptor).toMatchObject({ format: 'mlx', owner: { provider: 'external' } })
  expect(snapshot.plan.files.filter(({ group }) => group === 'target').map(({ local_path }) => local_path))
    .toContain('/fixture/mlx/model.safetensors')
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'atomic_splash_list_local_checkpoint', ...Array(4).fill('atomic_splash_probe_local_checkpoint_file'),
  ])
})

it.each([
  ['original', { torch_dtype: 'bfloat16' }, undefined],
  ['modelopt', { torch_dtype: 'float16' }, { producer: { name: 'modelopt' }, quantization: { quant_algo: 'NVFP4' } }],
  ['compressed-tensors', { quantization_config: { quant_method: 'compressed-tensors' } }, undefined],
] as const)('uses verified safetensors configuration for the %s layout', async (format, configValue, quant) => {
  const sources = [
    blob('config.json', configValue),
    ...(quant ? [blob('hf_quant_config.json', quant)] : []),
    blob('tokenizer.json', {}),
    blob('tokenizer_config.json', {}),
  ]
  const weight = { ...lfsPart, rfilename: 'model.safetensors' }
  invoke.mockImplementation(async (_command, { file }) => {
    const data = sources.find(({ rfilename }) => rfilename === file.path)
    return data ? { source: 'hf-git-blob', oid: data.blobId, bytes: data.bytes.toString('base64') }
      : { source: 'hf-lfs', oid: weight.lfs.sha256 }
  })
  const snapshot = await inspect({ ...repo, siblings: [...sources, weight] }, pinned(weight.rfilename))
  expect(snapshot.plan.descriptor.format).toBe(format)
  expect(snapshot.plan.files.find(({ role }) => role === 'weight')?.relative_path).toBe('model.safetensors')
})
