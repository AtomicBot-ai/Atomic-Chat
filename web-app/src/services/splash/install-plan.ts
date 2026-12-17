import type {
  SplashCatalogCollection,
  SplashCatalogFileSet,
  SplashCatalogProfile,
  SplashFileGroup,
  SplashFileInput,
  SplashOwnerKey,
  SplashVariantDescriptor,
} from '@atomic-chat/core/contracts'
import { LLAMACPP_PROVIDERS, quantModelIds } from '@/lib/hub-installed'
import { parseHubFileUrl } from '@/lib/model-setup'
import type { CatalogModel } from '@/services/models/types'

type InstallFile = SplashFileInput & {
  sha256_source?: 'hf-lfs' | 'hf-lfs-etag' | 'hf-git-blob'
  source_oid?: string
  source?: { repo: string; revision: string; path: string; public?: boolean }
}

export interface SplashInstallPlan {
  name: string
  descriptor: Omit<SplashVariantDescriptor, 'files'>
  files: InstallFile[]
  replace_version?: string
  rebind_from?: string
}

interface Selection {
  profileId: string
  vision: boolean
  adapter?: string
  localTarget?: { id: string; path: string }
  registeredTarget?: { owner: SplashOwnerKey; path: string }
  localDraft?: string
}

export function findInstalledSplashWeight(
  catalog: SplashCatalogCollection,
  profile: SplashCatalogProfile,
  model: CatalogModel,
  providers: readonly ModelProvider[]
): Selection['registeredTarget'] {
  const [file] = profile.target.files
  if (profile.format !== 'gguf' || profile.target.files.length !== 1 || file?.role !== 'weight')
    return
  const source = catalog.sources[profile.target.source]
  const quant = model.quants?.find(({ path }) => {
    const url = parseHubFileUrl(path)
    return url?.repo.toLowerCase() === source.repo.toLowerCase() && url.file === file.path
  })
  if (!quant) return
  const ids = quantModelIds(model, quant.model_id)
  for (const provider of LLAMACPP_PROVIDERS) {
    const installed = providers.find((entry) => entry.provider === provider)?.models
      .find(({ id, path, missing }) => !!path && !missing && ids.includes(id))
    if (installed?.path) {
      return {
        owner: { provider, model_id: installed.id, variant_id: profile.id },
        path: installed.path,
      }
    }
  }
}

export function splashInstallPlan(
  catalog: SplashCatalogCollection,
  selection: Selection
): SplashInstallPlan {
  const { profileId, vision, adapter, localTarget, localDraft } = selection
  const profile = catalog.profiles.find(({ id }) => id === profileId)
  if (!profile || (vision && !profile.vision)) {
    throw new Error('This Splash profile does not offer the selected files.')
  }
  const adapterSet = profile.adapters?.find(({ source }) => source === adapter)
  if (adapter && !adapterSet)
    throw new Error('This Splash profile does not offer the selected adapter.')
  const registeredTarget = !localTarget && !vision && profile.target.files.length === 1
    ? selection.registeredTarget
    : undefined

  const filesFor = (
    group: SplashFileGroup,
    set: SplashCatalogFileSet,
    folder?: string,
    knownPath?: string
  ): InstallFile[] => {
    const source = catalog.sources[set.source]
    return set.files.map(({ path, role, install_path }) => ({
      ...source.files[path],
      group,
      role,
      relative_path: install_path ?? path,
      ...(knownPath || folder
        ? { local_path: knownPath ?? `${folder?.replace(/\/+$/, '')}/${path}` }
        : { source: { repo: source.repo, revision: source.revision, path, ...(source.access === 'public' && { public: true }) } }),
    }))
  }

  const variant = [profile.id, vision ? 'vision' : 'text', adapter]
    .filter(Boolean)
    .join('-')
  const provider: SplashOwnerKey['provider'] = localTarget
    ? 'external'
    : profile.format === 'mlx'
      ? 'mlx'
      : profile.format !== 'gguf'
        ? 'splash'
        : /^(PQ2_0|PTQ1_0)$/i.test(profile.quant)
          ? 'atomic-prism'
          : 'llamacpp-upstream'
  const baseId = `atomic-splash-${profile.id}-${vision ? 'vision' : 'text'}`
  return {
    name:
      'title' in profile.card
        ? profile.card.title
        : `${profile.family} ${profile.quant}`,
    descriptor: {
      model_id: localTarget
        ? `atomic/${variant}-${localTarget.id}`
        : `atomic/${variant}`,
      variant_id: variant,
      owner: registeredTarget?.owner ?? {
        provider,
        model_id: localTarget?.id ?? baseId,
        variant_id: profile.id,
      },
      profile_id: profile.id,
      language_only: !vision,
      family: profile.family,
      format: profile.format,
      quant: profile.quant,
    },
    files: [
      ...filesFor('target', profile.target, localTarget?.path, registeredTarget?.path),
      ...filesFor('draft', profile.draft, localDraft),
      ...(vision && profile.vision
        ? filesFor(
            'vision',
            { source: profile.target.source, files: profile.vision.files },
            localTarget?.path
          )
        : []),
      ...(adapterSet ? filesFor('adapter', adapterSet) : []),
    ],
  }
}
