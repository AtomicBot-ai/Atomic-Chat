import { projectSplashCollection } from '@atomic-chat/core/client'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { ServiceHub } from '@/services'
import { engineBuildCatalog } from '@/services/engine-builds/core'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import { unifiedModelCatalog } from '@/services/unified-model-catalog'
import { splashHubCards } from '@/services/splash/catalog'
import {
  findInstalledSplashWeight,
  splashInstallPlan,
  type SplashInstallPlan,
} from '@/services/splash/install-plan'
import {
  acquireSplashJob,
  checkSplashBinding,
  checkSplashPlan,
} from '@/services/splash/install'
import { hubRepoId } from '@/lib/hub-model-facts'

export type SplashChoice = {
  provider: 'splash'
  plan: SplashInstallPlan
  jobId: string
  launchId?: string
  gated: boolean
  target: {
    repo: string
    revision: string
    weight?: string
    projector?: string
  }
}

function installedSplash(plan: SplashInstallPlan, providers: ModelProvider[]) {
  const d = plan.descriptor
  return providers
    .find((p) => p.provider === 'splash')
    ?.models.find(
      ({ splash, missing }) =>
        !missing &&
        splash?.model_id === d.model_id &&
        splash.variant_id === d.variant_id &&
        splash.owner.provider === d.owner.provider &&
        splash.owner.model_id === d.owner.model_id &&
        splash.owner.variant_id === d.owner.variant_id
    )
}

export async function splashCandidates(
  includeVision: boolean
): Promise<SplashChoice[]> {
  const catalog = await unifiedModelCatalog()
  const shelf = projectSplashCollection(catalog)
  const providers = useModelProvider.getState().providers
  const cards = new Map(
    splashHubCards([], catalog).map((card) => [
      hubRepoId(card).toLowerCase(),
      card,
    ])
  )
  const profiles = [...shelf.profiles].sort(
    (a, b) =>
      Number(b.recommended) - Number(a.recommended) ||
      Number(
        shelf.sources[b.target.source]!.repo.toLowerCase().startsWith(
          'atomicchat/'
        )
      ) -
        Number(
          shelf.sources[a.target.source]!.repo.toLowerCase().startsWith(
            'atomicchat/'
          )
        )
  )
  return profiles.flatMap((profile) => {
    const source = shelf.sources[profile.target.source]!
    const draft = shelf.sources[profile.draft.source]!
    const card = cards.get(source.repo.toLowerCase())
    const registeredTarget =
      card && findInstalledSplashWeight(shelf, profile, card, providers)
    const weights = profile.target.files.filter((f) => f.role === 'weight')
    return (includeVision && profile.vision ? [false, true] : [false]).map(
      (vision) => {
        const plan = splashInstallPlan(shelf, {
          profileId: profile.id,
          vision,
          registeredTarget,
        })
        const installed = installedSplash(plan, providers)
        return {
          provider: 'splash',
          plan,
          jobId: crypto.randomUUID(),
          launchId: installed?.id,
          gated:
            draft.access !== 'public' ||
            (source.access !== 'public' &&
              plan.files.some((f) => f.group === 'target' && f.source)),
          target: {
            repo: source.repo,
            revision: source.revision,
            weight:
              profile.format === 'gguf' && weights.length === 1
                ? weights[0]?.path
                : undefined,
            projector: vision
              ? profile.vision?.files.find((f) => f.role === 'projector')?.path
              : undefined,
          },
        }
      }
    )
  })
}

export async function checkOnboardingSplash(entry: SplashChoice) {
  const binding = installedSplash(
    entry.plan,
    useModelProvider.getState().providers
  )?.splash
  const check = binding
    ? await checkSplashBinding(binding)
    : await checkSplashPlan(entry.plan)
  const compatible = binding
    ? check.compatibility !== 'incompatible' &&
      check.disk.transfer_bytes === 0 &&
      !check.missing_roles.length
    : check.compatibility === 'metadata-compatible' &&
      (!check.owner_version ||
        entry.plan.files.some((f) => f.group === 'target' && f.local_path))
  const shortfall = check.disk.volumes?.some(
    (v) => (v.shortfall_bytes ?? 0) > 0
  )
  return {
    verdict: compatible && !shortfall ? 'ok' : 'incompatible',
    reason:
      check.reasons.join(' ') || 'The selected Splash package is unavailable.',
  }
}

export async function prepareOnboardingSplash(
  entry: SplashChoice,
  services: ServiceHub,
  token?: string
) {
  const build = await engineBuildCatalog('splash')
  if (!build.host_backend_id)
    throw new Error(build.host_reason ?? 'Splash is unavailable on this Mac.')
  if (!build.active) {
    await installEngineBuildWithProgress('splash', {
      taskId: engineBuildTaskId('splash', 'onboarding'),
    })
  }
  const check = await checkOnboardingSplash(entry)
  if (check.verdict !== 'ok') throw new Error(check.reason)
  if (!installedSplash(entry.plan, useModelProvider.getState().providers)) {
    const job = await acquireSplashJob(entry.jobId, token, entry.plan)
    if (job.phase !== 'installed')
      throw new Error(job.error ?? 'Splash preparation did not finish.')
  }
  const providers = await services.providers().getProviders()
  useModelProvider.getState().setProviders(providers)
  const installed = installedSplash(entry.plan, providers)
  if (!installed?.splash)
    throw new Error('The prepared Splash model was not found in the library.')
  const ready = await checkSplashBinding(installed.splash)
  if (
    ready.compatibility === 'incompatible' ||
    ready.disk.transfer_bytes > 0 ||
    ready.missing_roles.length
  )
    throw new Error('The Splash model is unavailable.')
  return { modelId: installed.id }
}
