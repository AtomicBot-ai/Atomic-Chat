import { invoke } from '@tauri-apps/api/core'
import type {
  SplashCatalogCollection,
  SplashCatalogProfile,
  SplashCatalogSource,
  SplashFamily,
  SplashFileRole,
  SplashFormat,
} from '@atomic-chat/core/contracts'
import { groupGgufShards, isGgufShard } from '@/lib/models'
import { parseHubFileUrl } from '@/lib/model-setup'
import { quantFromModelId } from '@/lib/telemetry'
import { downloadProxyConfig } from '@/services/diffusion/transfer'
import type { CatalogModel, HuggingFaceRepo } from '@/services/models/types'
import { splashInstallPlan, type SplashInstallPlan } from './install-plan'

const noPin = 'Hugging Face could not verify this Splash file. Import local files instead.'
const immutable = /^[a-f0-9]{40}$/
const hash = /^[a-f0-9]{64}$/
const maxShards = 64
type Sibling = NonNullable<HuggingFaceRepo['siblings']>[number]
type FileKind = 'gguf' | 'safetensors' | 'json' | 'auxiliary'
type HashSource = 'hf-lfs' | 'hf-lfs-etag' | 'hf-git-blob'
type Probe = { source: HashSource; oid: string; bytes?: string }
type Weight = { path: string; size: number; sha256: string }
type VerifiedFile = Weight & {
  role: SplashFileRole
  install_path?: string
  proof?: Pick<Probe, 'source' | 'oid'>
}

function checkedPath(path: string) {
  return path.length <= 1024 && path.split('/').every((segment) =>
    segment && !segment.startsWith('.') && !/[\\:*?"<>|]/.test(segment) && !/\p{Cc}/u.test(segment) && !/[. ]$/.test(segment)
  )
}

function snapshotKey(source: NonNullable<ReturnType<typeof parseHubFileUrl>>) {
  const { repo, revision, file } = source
  const item = /\.safetensors$/i.test(file) ? file.slice(0, file.lastIndexOf('/') + 1) : file
  return JSON.stringify([repo.toLowerCase(), revision, item])
}

export function snapshotChoices(model: CatalogModel, catalog?: SplashCatalogCollection) {
  const pinned = new Set(model.splashProfiles?.flatMap(({ target }) => {
    const source = catalog?.sources[target.source]
    return source ? target.files.filter(({ role }) => role === 'weight')
      .map(({ path }) => snapshotKey({ repo: source.repo, revision: source.revision, file: path })) : []
  }))
  const gguf = model.quants?.filter(({ path }) => {
    const source = parseHubFileUrl(path)
    return source && !/ptq1_0/i.test(path) && !pinned.has(snapshotKey(source))
  }) ?? []
  const folders = new Map<string, NonNullable<CatalogModel['safetensors_files']>[number]>()
  for (const weight of model.safetensors_files ?? []) {
    const source = parseHubFileUrl(weight.path)
    if (!source || /(?:^|\/)(?:adapter_model|optimizer|training_args)\./i.test(source.file)) continue
    const { file } = source
    const key = snapshotKey(source)
    const folder = file.slice(0, file.lastIndexOf('/'))
    if (!pinned.has(key) && !folders.has(key)) {
      folders.set(key, { ...weight, model_id: folder || 'Safetensors' })
    }
  }
  return [...gguf, ...folders.values()]
}

function ggufFiles(repo: HuggingFaceRepo, path: string) {
  if (/ptq1_0/i.test(path)) throw new Error(noPin)
  const weights = groupGgufShards(repo.siblings ?? []).find((parts) =>
    parts[0]?.rfilename === path
  )
  if (!weights || weights.length > maxShards || (isGgufShard(path) &&
    weights.some(({ rfilename }, index) => {
      const match = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(rfilename)
      return Number(match?.[1]) !== index + 1 || Number(match?.[2]) !== weights.length
    }))) throw new Error(noPin)
  return weights
}

const digest = async (algorithm: 'SHA-1' | 'SHA-256', data: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest(algorithm, data)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('')

function object(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error('Invalid Splash checkpoint metadata.')
}

async function probeFile(
  repo: HuggingFaceRepo, entry: Sibling, kind: FileKind, token?: string
) {
  const path = entry.rfilename
  const size = entry.lfs?.size ?? entry.size
  if (!checkedPath(path) || !size || !Number.isSafeInteger(size) || size < 1) throw new Error(noPin)
  const sha256 = entry.lfs?.sha256
  const gitOid = entry.blobId
  if (sha256 !== undefined && !hash.test(sha256)) throw new Error(noPin)
  const response = await invoke<Probe>('atomic_splash_probe_snapshot_file', {
    file: { repo: repo.modelId, revision: repo.sha, path, size, kind, sha256, git_oid: gitOid },
    token, proxy: downloadProxyConfig(),
  })
  const { source, oid } = response
  const data = response.bytes === undefined ? undefined : Uint8Array.from(atob(response.bytes), (v) => v.charCodeAt(0))
  if (data && data.length !== size) throw new Error(noPin)
  let pin = oid
  if (source === 'hf-git-blob') {
    if (!data || !immutable.test(oid) || oid !== gitOid || sha256) throw new Error(noPin)
    const prefix = new TextEncoder().encode(`blob ${size}\0`)
    const blob = new Uint8Array(prefix.length + data.length)
    blob.set(prefix)
    blob.set(data, prefix.length)
    if (await digest('SHA-1', blob) !== oid) throw new Error(noPin)
    pin = await digest('SHA-256', data)
  } else if (!hash.test(oid) || (sha256 && oid !== sha256) ||
             (data && await digest('SHA-256', data) !== oid)) {
    throw new Error(noPin)
  }
  const metadata = kind === 'json' && data
    ? object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)))
    : undefined
  return { path, size, sha256: pin, proof: { source, oid }, metadata }
}

async function batches<T, R>(values: T[], read: (value: T) => Promise<R>) {
  const results: R[] = []
  for (let i = 0; i < values.length; i += 4) {
    results.push(...await Promise.all(values.slice(i, i + 4).map(read)))
  }
  return results
}

function checkpointFormat(
  repo: { library_name?: string; tags?: string[] },
  config: Record<string, unknown>,
  quantConfig?: Record<string, unknown>
): { format: SplashFormat; quant: string } {
  const quantization = config.quantization_config ? object(config.quantization_config) : undefined
  const method = typeof quantization?.quant_method === 'string' ? quantization.quant_method.toLowerCase() : undefined
  const producer = quantConfig?.producer
  if (producer && object(producer).name === 'modelopt') {
    const quant = quantConfig?.quantization && object(quantConfig.quantization).quant_algo
    if (typeof quant === 'string') return { format: 'modelopt', quant }
  }
  if (method === 'compressed-tensors') return { format: 'compressed-tensors', quant: 'compressed-tensors' }
  if (method?.startsWith('modelopt')) return { format: 'modelopt', quant: method }
  if (config.quantization || repo.library_name === 'mlx' || repo.tags?.includes('mlx')) {
    if (method && method !== 'mlx') throw new Error('Unsupported safetensors quantization for Splash.')
    const bits = config.quantization && object(config.quantization).bits
    return { format: 'mlx', quant: typeof bits === 'number' ? `${bits}bit` : 'MLX' }
  }
  if (quantization) throw new Error('Unsupported safetensors quantization for Splash.')
  return { format: 'original', quant: typeof config.torch_dtype === 'string' ? config.torch_dtype : 'safetensors' }
}

const optionalFiles: Record<string, SplashFileRole> = {
  'generation_config.json': 'config',
  'quantize_config.json': 'config',
  'chat_template.jinja': 'template',
  'special_tokens_map.json': 'tokenizer',
  'added_tokens.json': 'tokenizer',
  'vocab.json': 'tokenizer',
  'merges.txt': 'tokenizer',
  'tokenizer.model': 'tokenizer',
  'preprocessor_config.json': 'processor',
  'processor_config.json': 'processor',
}

type CheckpointReader = (
  path: string, role: SplashFileRole, kind: FileKind
) => Promise<VerifiedFile & { metadata?: Record<string, unknown> }>

async function checkpointFiles(
  paths: readonly string[], read: CheckpointReader, repo: { library_name?: string; tags?: string[] }
) {
  const available = new Set(paths)
  const requireFile = (path: string) => {
    if (!available.has(path) || !checkedPath(path)) throw new Error(`The Splash snapshot is missing ${path}.`)
  }
  const config = await read('config.json', 'config', 'json')
  if (!config.metadata) throw new Error('Missing verified safetensors configuration.')
  const quantConfig = available.has('hf_quant_config.json')
    ? await read('hf_quant_config.json', 'config', 'json') : undefined
  const layout = checkpointFormat(repo, config.metadata, quantConfig?.metadata)
  const indices = paths.filter((path) => !path.includes('/') && path.endsWith('.safetensors.index.json'))
  if (indices.length > 1) throw new Error('This folder has several safetensors checkpoints. Choose a separate snapshot.')
  const index = indices.length ? await read(indices[0], 'index', 'json') : undefined
  const shards = index
    ? [...new Set(Object.values(object(index.metadata?.weight_map)))]
    : paths.filter((path) =>
      !path.includes('/') && path.endsWith('.safetensors') && !/^(?:adapter_model|optimizer)\./i.test(path))
  if (!shards.length || shards.length > maxShards || (!index && shards.length > 1) ||
      !shards.every((path): path is string => typeof path === 'string' && path.endsWith('.safetensors') && checkedPath(path))) {
    throw new Error('The safetensors shard index is missing or invalid.')
  }
  const tokenizerNames = ['tokenizer.json', 'tokenizer_config.json']
  const tokenizerFolder = tokenizerNames.every((path) => available.has(path)) ? '' : 'tokenizer-compat/'
  const sidecars = tokenizerNames.map((name) => [tokenizerFolder + name, 'tokenizer'] as const)
  const optional = Object.entries(optionalFiles).flatMap(([name, role]) =>
    [name, ...(tokenizerFolder && role === 'tokenizer' ? [tokenizerFolder + name] : [])]
      .filter((path) => available.has(path)).map((path) => [path, role] as const))
  for (const [path] of sidecars) requireFile(path)
  for (const shard of shards) requireFile(shard)
  const files = [config, ...(quantConfig ? [quantConfig] : []), ...(index ? [index] : []),
    ...await batches([...sidecars, ...optional], ([path, role]) => read(path, role, 'auxiliary')),
    ...await batches(shards, (path) => read(path, 'weight', 'safetensors')),
  ]
  const vision = Boolean(config.metadata.vision_config && typeof config.metadata.vision_config === 'object')
  return { ...layout, files, identityPath: index?.install_path ?? shards[0], vision }
}

async function checkpoint(repo: HuggingFaceRepo, selected: string, token?: string) {
  const folder = selected.slice(0, selected.lastIndexOf('/') + 1)
  const entries = new Map((repo.siblings ?? []).filter(({ rfilename }) => rfilename.startsWith(folder))
    .map((entry) => [entry.rfilename.slice(folder.length), entry]))
  if (!entries.has(selected.slice(folder.length))) throw new Error(noPin)
  const result = await checkpointFiles([...entries.keys()], async (path, role, kind) => {
    const entry = entries.get(path)
    if (!entry || !checkedPath(path)) throw new Error(`The Splash snapshot is missing ${path}.`)
    return { ...await probeFile(repo, entry, kind, token), role, install_path: path }
  }, repo)
  return { ...result, identityPath: folder + result.identityPath }
}

export function snapshotDrafts(catalog: SplashCatalogCollection, family: SplashFamily) {
  const sameFamily = catalog.profiles.filter((profile) => profile.family === family)
  const ordered = [...sameFamily.filter(({ recommended }) => recommended),
    ...sameFamily.filter(({ recommended }) => !recommended)]
  return [...new Map(ordered.map(({ draft }) => [JSON.stringify(draft), draft])).values()]
}

export interface SplashSnapshot {
  url: string
  plan: SplashInstallPlan
  visionPlan?: SplashInstallPlan
  catalog: SplashCatalogCollection
  profile: SplashCatalogProfile
  localFolder?: string
}

async function planForFiles(
  target: Pick<SplashCatalogSource, 'repo' | 'revision' | 'access'>,
  selected: { files: VerifiedFile[]; format: SplashFormat; quant: string; identityPath: string; vision?: boolean },
  fileUrl: string,
  draft: SplashCatalogProfile['draft'],
  family: SplashFamily,
  catalog: SplashCatalogCollection,
  localFolder?: string
): Promise<SplashSnapshot> {
  const { files, format, quant, identityPath } = selected
  const identity = new TextEncoder().encode(JSON.stringify([target.repo.toLowerCase(), identityPath, draft, ...(localFolder ? [localFolder] : [])]))
  const id = 'snapshot-' + (await digest('SHA-256', identity)).slice(0, 32)
  const profile: SplashCatalogProfile = {
    id,
    family,
    format,
    quant,
    card: { id, title: `${target.repo} · ${quant}` },
    recommended: false,
    target: { source: id, files: files.map(({ path, role, install_path }) => ({ path, role, install_path })) },
    draft,
    ...(selected.vision && family !== 'Flint' && { vision: { files: [] } }),
  }
  const snapshot = {
    header: catalog.header,
    sources: {
      ...catalog.sources,
      [id]: {
        ...target,
        files: Object.fromEntries(files.map(({ path, size, sha256 }) => [path, { size, sha256 }])),
      },
    },
    profiles: [profile],
  }
  const proofByPath = new Map(files.map(({ path, proof }) => [path, proof]))
  const plan = (vision: boolean): SplashInstallPlan => {
    const planned = splashInstallPlan(snapshot, {
      profileId: id,
      vision,
      ...(localFolder && { localTarget: { id, path: localFolder } }),
    })
    const descriptor = { ...planned.descriptor }
    delete descriptor.profile_id
    if (!localFolder) descriptor.owner.provider = 'splash'
    return {
      ...planned,
      descriptor,
      files: planned.files.map((file) => {
        const proof = file.group === 'target' && file.source && proofByPath.get(file.source.path)
        return proof ? { ...file, sha256_source: proof.source, source_oid: proof.oid } : file
      }),
    }
  }
  return {
    url: fileUrl,
    catalog: snapshot,
    profile,
    localFolder,
    plan: plan(false),
    ...(profile.vision && { visionPlan: plan(true) }),
  }
}

export async function inspectSplashSnapshot(
  repo: HuggingFaceRepo,
  fileUrl: string,
  draft: SplashCatalogProfile['draft'],
  family: SplashFamily,
  catalog: SplashCatalogCollection,
  token?: string
): Promise<SplashSnapshot> {
  const request = parseHubFileUrl(fileUrl)
  if (!request || request.repo.toLowerCase() !== repo.modelId.toLowerCase() ||
      !immutable.test(repo.sha) ||
      (request.revision && immutable.test(request.revision) && request.revision !== repo.sha))
    throw new Error(noPin)
  const { file } = request
  const selected = file.endsWith('.safetensors')
    ? await checkpoint(repo, file, token)
    : {
        files: await batches(ggufFiles(repo, file), async (entry) => ({
          ...await probeFile(repo, entry, 'gguf', token), role: 'weight' as const,
        })),
        format: 'gguf' as const, quant: quantFromModelId(file) ?? 'GGUF', identityPath: file,
      }
  return planForFiles({
    repo: repo.modelId, revision: repo.sha, access: repo.private || repo.gated ? 'gated-manual' : 'public',
  }, selected, fileUrl, draft, family, catalog)
}

export async function inspectLocalSplashWeights(
  fileUrl: string,
  folder: string,
  draft: SplashCatalogProfile['draft'],
  family: SplashFamily,
  catalog: SplashCatalogCollection
) {
  const remote = parseHubFileUrl(fileUrl)
  if (!remote) throw new Error('Choose a model variant before importing local files.')
  if (remote.file.endsWith('.safetensors')) {
    const found = await invoke<{ folder: string; paths: string[] }>('atomic_splash_list_local_checkpoint', { folder })
    const selected = await checkpointFiles(found.paths, async (path, role, kind) => {
      const probe = await invoke<Weight & { metadata?: Record<string, unknown> }>(
        'atomic_splash_probe_local_checkpoint_file', { folder: found.folder, path, kind }
      )
      return { ...probe, role, install_path: path }
    }, {})
    return planForFiles({ repo: remote.repo, revision: 'local', access: 'public' }, selected,
      fileUrl, draft, family, catalog, found.folder)
  }
  const found = await invoke<{ folder: string; files: Weight[] }>('atomic_splash_probe_local_weights', {
    folder, first: remote.file,
  })
  return planForFiles({ repo: remote.repo, revision: 'local', access: 'public' }, {
    files: found.files.map((file) => ({ ...file, role: 'weight' })),
    format: 'gguf',
    quant: quantFromModelId(remote.file) ?? 'GGUF',
    identityPath: remote.file,
  }, fileUrl, draft, family, catalog, found.folder)
}
