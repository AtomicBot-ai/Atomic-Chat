/** An MLX request records the complete selected tree before the engine opens a file. */
import {
  atomicMlxFileTree,
  beginAtomicModelPreparation,
  readAtomicDownloadPlan,
  saveAtomicDownloadPlan,
} from '@janhq/core'
import type { ModelsService } from '@/services/models/types'
import {
  describeDownloadRefusal,
  preflightDownloadDiskSpace,
} from '@/services/models/downloadPreflight'

export async function mlxDownloadOptions(
  service: ModelsService,
  modelId: string,
  repo: string,
  resume: boolean,
  token?: string,
  revision?: string
) {
  const id = `request:mlx/${modelId}`
  let plan = resume ? readAtomicDownloadPlan(id) : undefined
  if (resume && !plan)
    throw new Error(
      'This download has no recorded model plan. Start a new download; partial files were kept.'
    )
  if (!plan) {
    if (revision !== undefined && !/^[0-9a-f]{40}$/.test(revision))
      throw new Error('Invalid MLX model commit')
    const preparation = beginAtomicModelPreparation(
      `mlx/${modelId.replace(/[^A-Za-z0-9_/:-]/g, '_')}`
    )
    try {
      const files = revision ? atomicMlxFileTree(repo, revision) : undefined
      const meta =
        revision &&
        files?.length &&
        files.every((file) => file.sha256) &&
        files.some((file) => file.path === 'config.json')
          ? {
              sha: revision,
              siblings: files.map((file) => ({
                rfilename: file.path,
                size: file.size,
                lfs: { size: file.size, sha256: file.sha256! },
              })),
            }
          : await service.fetchHuggingFaceRepo(
              repo,
              token,
              revision,
              preparation.signal
            )
      preparation.signal.throwIfAborted()
      if (!meta || !/^[0-9a-f]{40}$/.test(meta.sha) || !meta.siblings?.length)
        throw new Error('Hugging Face did not supply an immutable MLX tree')
      if (revision && meta.sha !== revision)
        throw new Error('Hugging Face returned another MLX model commit')
      const selectedRevision = meta.sha
      plan = {
        version: 1,
        files: meta.siblings.map((file) => {
          const path = file.rfilename
          const size = file.lfs?.size ?? file.size
          if (
            path
              .split(/[\\/]/)
              .some((part) => !part || part === '.' || part === '..') ||
            !Number.isSafeInteger(size) ||
            size! < 0
          )
            throw new Error(`Invalid MLX file metadata: ${path}`)
          return {
            url: `https://huggingface.co/${repo}/resolve/${selectedRevision}/${path.split('/').map(encodeURIComponent).join('/')}`,
            save_path: path,
            size: size!,
            ...(file.lfs?.sha256 ? { sha256: file.lfs.sha256 } : {}),
            source: { repo, revision: selectedRevision, path },
            purpose: path.endsWith('.safetensors')
              ? 'weights'
              : 'configuration',
          }
        }),
      }
      const weights = plan.files.find((file) =>
        file.source?.path.endsWith('.safetensors')
      )
      if (!weights) throw new Error('No safetensors file found in repository')
      const refusal = await preflightDownloadDiskSpace({
        modelPath: weights.url,
        modelSize: plan.files.reduce((total, file) => total + file.size!, 0),
        largestFileBytes: Math.max(...plan.files.map((file) => file.size!)),
      })
      if (refusal?.kind === 'fs_file_limit')
        throw new Error(describeDownloadRefusal(refusal, modelId).description)
      if (refusal)
        throw new Error(
          `Not enough disk space for this MLX model: ${refusal.needed} bytes needed, ${refusal.available} available.`
        )
      preparation.signal.throwIfAborted()
      saveAtomicDownloadPlan(id, plan)
    } finally {
      preparation.finish()
    }
  }
  const main = plan.files.find((file) =>
    file.source?.path.toLowerCase().endsWith('.safetensors')
  )
  if (!main) throw new Error('No safetensors file found in repository')
  return {
    modelPath: main.url,
    modelSize: main.size ?? undefined,
    modelSha256: main.sha256 ?? undefined,
    files: plan.files
      .filter((file) => file !== main)
      .map((file) => ({
        url: file.url,
        filename: file.source!.path,
        size: file.size ?? undefined,
        sha256: file.sha256 ?? undefined,
      })),
    resume,
  }
}
