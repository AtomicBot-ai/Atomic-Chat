import {
  atomicModelCatalogBaseline,
  type AtomicModelCatalog,
  type AtomicTransferItem,
} from '@janhq/core'
import type { CatalogModel } from '@/services/models/types'
import { sparkOffers } from './rtx-spark'
import type { SparkProfile } from './rtx-spark-profiles'

let bundled: AtomicModelCatalog | undefined

// Resolve against the audited app snapshot. A newer discovery feed can have other
// files carrying the same quant label, particularly the Flash Next M64 shard set.
export function sparkFiles(
  p: SparkProfile,
  catalog = (bundled ??= atomicModelCatalogBaseline())
) {
  // Bolt is pinned exclusively for Spark, outside the general chat catalog.
  const target =
    catalog.models[
      (p.bucket === 0 ? 'auxiliary:rtx-spark:target:' : 'chat:') + p.repo
    ]
  const draft = catalog.models['auxiliary:rtx-spark:' + p.repo]
  const file = (
    entry: typeof target,
    path: string,
    save_path: string,
    purpose: string
  ) => {
    const f = entry.files?.find((f) => f.path === path)
    if (!f?.sha256) throw new Error('Missing RTX Spark catalog file: ' + path)
    const { repo, model_name, revision } = entry.definition
    return {
      url:
        'https://huggingface.co/' +
        (model_name ?? repo) +
        '/resolve/' +
        revision +
        '/' +
        path,
      save_path,
      purpose,
      size: f.size,
      sha256: f.sha256,
    }
  }
  return [
    ...p.weights.map((path) =>
      file(target, path, p.weights.length > 1 ? path : 'model.gguf', 'weights')
    ),
    file(target, p.mmproj, 'mmproj.gguf', 'projector'),
    file(
      draft,
      String(draft.variants.default.selection),
      'spark-draft.gguf',
      'draft'
    ),
  ]
}

export function sparkCard(p: SparkProfile): CatalogModel {
  const files = sparkFiles(p)
  const projector = files[p.weights.length]
  const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(2) + ' GB'
  return {
    model_name: p.repo,
    developer: 'AtomicChat',
    revision: files[0].url.split('/resolve/')[1].split('/')[0],
    description: '',
    downloads: 0,
    library_name: 'gguf',
    tools: true,
    quants: [
      {
        model_id: p.id,
        path: files[0].url,
        file_size: gb(files.reduce((n, f) => n + f.size, 0) - projector.size),
      },
    ],
    mmproj_models: [
      {
        model_id: p.mmproj.slice(0, -5),
        path: projector.url,
        file_size: gb(projector.size),
      },
    ],
  }
}

export function sparkDownload(
  memory: number | undefined,
  provider: string,
  id: string,
  modelUrl: string,
  projectorUrl?: string
) {
  if (!memory || provider !== 'llamacpp-upstream') return
  const p = sparkOffers(memory).find((p) => p.id === id)
  if (!p) return
  const files = sparkFiles(p)
  if (files[0].url !== modelUrl || files[p.weights.length].url !== projectorUrl)
    return
  return { recipe: p.recipe, files }
}

export function verifySparkPlan(
  expected: ReturnType<typeof sparkDownload>,
  files: AtomicTransferItem[]
) {
  if (
    !expected ||
    files.length !== expected.files.length ||
    expected.files.some(
      (f, i) =>
        f.url !== files[i].url ||
        f.sha256 !== files[i].sha256 ||
        f.size !== files[i].size ||
        f.save_path !== files[i].save_path ||
        f.purpose !== files[i].purpose
    )
  )
    throw new Error(
      'The saved RTX Spark download does not match the recipe. Start a new download.'
    )
}
