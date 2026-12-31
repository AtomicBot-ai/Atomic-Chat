import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { findAtomicModel, matchesAtomicQuant } from '@/lib/atomic-engine-model-id'
import { checkAtomicEngineModel } from '@/lib/hub-model-engines'
import { Button } from '@/components/ui/button'
import { route } from '@/constants/routes'
import { engineSettingsLink } from '@/lib/engine-settings-link'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import {
  engineUpdateTaskId,
  updateEngineWithProgress,
} from '@/services/engines/update'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { switchToModel } from '@/utils/switchModel'

const engine = 'atomic-engine'
/** One action for the engine settings and the GGUF card. The card always opens the chosen provider. */
export function AtomicEngineAction({
  modelIds,
  primary = false,
}: {
  modelIds?: string[]
  primary?: boolean
}) {
  const { t } = useTranslation()
  const versions = useEngineVersionsStore((state) => state.engines[engine])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const services = useServiceHub(),
    navigate = useNavigate()
  const tag = versions?.latest?.version
  const installed = !!versions?.active
  const selectedId = modelIds?.[0]
  const buildKey = versions?.active && JSON.stringify([versions.active, selectedId])
  const [checked, setChecked] = useState<{ key: string; quants: string[] }>()
  useEffect(() => {
    if (!selectedId || !buildKey) return
    let active = true
    void checkAtomicEngineModel(selectedId)
      .then((result) => {
        if (active && Array.isArray(result?.quants))
          setChecked({ key: buildKey, quants: result.quants })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [selectedId, buildKey])
  const unsupported =
    !!modelIds &&
    !!checked &&
    checked.key === buildKey &&
    !matchesAtomicQuant(checked.quants, modelIds)
  const update = versions?.update.needed && (!modelIds || unsupported)
  const installedModelId = useModelProvider((state) => {
    const models = state.providers.find((p) => p.provider === engine)?.models
    if (!models || !modelIds) return
    return models.find((m) => modelIds.includes(m.id))?.id ??
      (selectedId && findAtomicModel(models, selectedId)?.id)
  })
  const action = update
    ? 'update'
    : !installed
      ? modelIds
        ? 'run'
        : 'install'
      : modelIds && installedModelId && !unsupported
        ? 'run'
        : undefined
  const apply = async () => {
    setError('')
    setBusy(true)
    try {
      if (modelIds) {
        if (!versions) await useEngineVersionsStore.getState().refresh()
        if (
          !useEngineVersionsStore.getState().engines[engine]?.active ||
          update
        ) {
          await navigate(
            engineSettingsLink(engine, update ? { engineUpdate: true } : {})
          )
          return
        }
        if (!installedModelId) return
        useModelProvider
          .getState()
          .selectModelProvider(engine, installedModelId)
        await navigate({
          to: route.home,
          params: {},
          search: { threadModel: { id: installedModelId, provider: engine } },
        })
        await switchToModel({
          modelId: installedModelId,
          providerName: engine,
          serviceHub: services,
        })
        return
      }
      if (!tag) return
      if (action === 'install')
        await installEngineBuildWithProgress(engine, {
          taskId: engineBuildTaskId(engine, tag),
        })
      else if (action === 'update')
        await updateEngineWithProgress(engine, {
          taskId: engineUpdateTaskId(engine, tag),
        })
      await useEngineVersionsStore.getState().refresh()
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : String((e as { message?: unknown })?.message ?? e)
      )
    } finally {
      setBusy(false)
    }
  }
  if (!modelIds && !installed && !tag)
    return (
      <span role="status" className="text-xs text-muted-foreground">
        {versions?.error?.message ??
          versions?.source_error ??
          t('hub:atomicEngine.pending')}
      </span>
    )
  if (
    installed &&
    modelIds &&
    !update &&
    (unsupported || !installedModelId) &&
    !error
  )
    return (
      <span role="status" className="text-xs text-muted-foreground">
        {t(
          unsupported
            ? 'hub:atomicEngine.quantUnsupported'
            : 'hub:atomicEngine.quantRequired'
        )}
      </span>
    )
  return (
    <div className="flex flex-col items-start gap-1">
      {action && (
        <Button
          size="sm"
          variant={primary ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => void apply()}
        >
          {t('hub:atomicEngine.' + action)}
        </Button>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
