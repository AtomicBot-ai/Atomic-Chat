import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmWontFitDownload } from '@/containers/ConfirmWontFitDownload'
import { pickMmprojModel } from '@/containers/SetupScreenHelpers'
import { useConfirmWontFitDownload } from '@/hooks/useConfirmWontFitDownload'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  findInstalledLocalModel,
  LLAMACPP_PROVIDERS,
} from '@/lib/hub-installed'
import { isAtomicEngineFile, isPrismGguf } from '@/lib/hub-model-engines'
import { parseFileSizeToBytes } from '@/lib/model-card'
import { prettyModelName } from '@/lib/model-display-name'
import { mlxModelId } from '@/lib/onboarding/downloads'
import { resolvePrismFile } from '@/lib/onboarding/engines'
import { ggufMatchIds, mlxMatchIds } from '@/lib/onboarding/jobs'
import {
  recommendedLlama,
  resolveEngines,
} from '@/lib/onboarding/resolve-engines'
import {
  formatBytes,
  getProviderTitle,
  LOCAL_LLAMACPP_PROVIDER,
} from '@/lib/utils'
import type { CatalogModel, ModelQuant } from '@/services/models/types'
import type { OnboardingChoice } from '@/stores/onboarding-store'
import { useHardwareModels } from './useHardwareModels'
import { useHubSetup, type SetupSelection } from './SetupContext'

type Props = {
  model: CatalogModel
  variant?: ModelQuant
  size?: string | null
  warn: boolean
}

export function HubSetupAction({ model, variant, size, warn }: Props) {
  const { t } = useTranslation()
  const setup = useHubSetup()
  const services = useServiceHub()
  const { guardWontFit, confirmation } = useConfirmWontFitDownload()
  const [selection, setSelection] = useState<SetupSelection | null>()
  const providers = useModelProvider((state) => state.providers)
  const ids = variant
    ? ggufMatchIds(model.developer, variant.model_id)
    : mlxMatchIds(model.developer, model.model_name)
  const installed = findInstalledLocalModel(
    providers,
    ids,
    variant ? LLAMACPP_PROVIDERS : ['mlx']
  )
  const taskId = variant?.model_id ?? mlxModelId(model)
  const projector = variant ? pickMmprojModel(model)?.path : undefined
  const mlxWeights = variant
    ? undefined
    : model.safetensors_files?.map((f) => f.path)
  const url = variant?.path ?? mlxWeights?.[0]
  const { matchingWeights } = useHardwareModels(
    url ? [{ url, revision: model.revision, projector, mlxWeights }] : [],
    null,
    null
  )
  const installedId = installed?.modelId
  const provider = installed?.provider
  const title = prettyModelName(model.model_name)

  useEffect(() => {
    let current = true
    setSelection(undefined)
    async function check() {
      const match =
        url && matchingWeights(url, model.revision, projector, mlxWeights)
      const target = provider
        ? { provider }
        : !variant
          ? { provider: 'mlx' }
          : isPrismGguf(model.model_name, variant.path)
            ? await resolvePrismFile(services.modelSetup(), variant.path)
            : { provider: LOCAL_LLAMACPP_PROVIDER }
      const choice: OnboardingChoice = {
        ...target,
        title,
        source: installedId ? 'library' : 'download',
        modelId: installedId ?? taskId,
        matchIds: ids,
        hardwareModels: match ? await match : [],
        atomicEngineFile: !!variant && isAtomicEngineFile(model, variant.path),
        pendingDownload: installedId
          ? undefined
          : {
              catalog: model,
              variant: variant ?? null,
              mmprojPath: projector,
              title,
              position: 0,
              taskId,
              isMlx: !variant,
              provider: target.provider,
              sizeBytes: parseFileSizeToBytes(size ?? undefined),
            },
      }
      const engines = await resolveEngines(choice, false, recommendedLlama())
      if (current) setSelection({ choice, engines })
    }
    void check().catch(() => {
      if (current) setSelection(null)
    })
    return () => {
      current = false
    }
    // Re-evaluate only for a different file or installation. Hardware discovery
    // publishes intermediate arrays while matchingWeights already awaits them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    taskId,
    model.model_name,
    model.revision,
    url,
    projector,
    installedId,
    provider,
  ])

  if (selection === undefined)
    return <span role="status">{t('common:loading')}</span>
  if (!selection?.engines.length)
    return <span role="alert">{t('onboarding:noEngine')}</span>
  const single = selection.engines.length === 1 ? selection.engines[0] : null
  return (
    <>
      {single && (
        <span className="text-xs text-muted-foreground">
          {[
            getProviderTitle(single.id),
            single.downloadBytes
              ? formatBytes(single.downloadBytes)
              : single.install && t('onboarding:engine.needsInstall'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      <Button
        size="sm"
        onClick={() =>
          guardWontFit(
            {
              name: title,
              level: warn && !installedId ? 'no' : null,
              reason: null,
            },
            () => setup?.pick(selection)
          )
        }
      >
        {t(
          !single
            ? 'onboarding:continue'
            : installedId && !single.install
              ? 'hub:useModel'
              : 'hub:download'
        )}
      </Button>
      <ConfirmWontFitDownload {...confirmation} />
    </>
  )
}
