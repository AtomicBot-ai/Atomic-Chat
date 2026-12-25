import { useMemo } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import {
  dismissResult,
  useDownloadResults,
  type RetryTarget,
} from '@/hooks/useDownloadResults'
import { useAgentModelSelection } from '@/hooks/useAgentModelSelection'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { engineDownloadLabel } from '@/lib/engineDownloadLabel'
import { composerDestination } from '@/lib/pi/composer-switch'
import { canUseAgentModel, agentChoices } from '@/lib/pi/agent-model'
import { useChatMode } from '@/lib/pi/navigation'
import { resumeDownload } from '@/lib/downloadResume'
import { installEngineUpdate } from '@/hooks/useEngineUpdate'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import type { DownloadRowProps } from './DownloadProgressRow'

export function useRetryDownload() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  return async function retry(id: string, target: RetryTarget) {
    const store = useDownloadStore.getState()
    if (store.downloads[id] || store.localDownloadingModels.has(id)) return
    dismissResult(id)
    if (target.kind === 'engine') {
      try {
        await installEngineUpdate(target.offer)
        await useEngineVersionsStore.getState().refresh()
      } catch {
        toast.error(t('providers:overview.updateFailed'))
      }
      return
    }
    if (target.kind === 'mlx') {
      const { startMlxDownload } = await import(
        '@/lib/models/start-mlx-download'
      )
      await startMlxDownload(serviceHub, id, target)
      return
    }
    const { path, projector, options, origin, skipVerification, resume } =
      target
    if (origin) store.setDownloadOrigin(id, origin)
    store.addLocalDownloadingModel(id)
    if (resume) {
      store.setResumeParams(id, {
        ...options,
        modelPath: path,
        mmprojPath: projector,
        skipVerification,
      })
      resumeDownload({ id, name: id }, { t, serviceHub })
    } else {
      const token = useGeneralSetting.getState().huggingfaceToken
      await serviceHub
        .models()
        .pullModelWithMetadata(
          id,
          path,
          projector,
          token,
          skipVerification,
          false,
          options
        )
        .catch(() => {
          /* The download listener reports the failure. */
        })
    }
  }
}

export function useDownloadResultRows() {
  const navigate = useNavigate()
  const results = useDownloadResults((state) => state.results)
  const providers = useModelProvider((state) => state.providers)
  const choices = useMemo(
    () =>
      new Map(
        agentChoices(providers)
          .filter(({ remote }) => !remote)
          .map((choice) => [choice.model.id, choice])
      ),
    [providers]
  )
  const { select, error, busy } = useAgentModelSelection(false)

  const retry = useRetryDownload()

  function agentAction(id: string, provider?: string) {
    const owner = provider
      ? providers.find((entry) => entry.provider === provider)
      : choices.get(id)?.provider
    if (
      !owner ||
      !canUseAgentModel(
        owner,
        owner.models.find((m) => m.id === id)
      )
    )
      return
    return async () => {
      if (busy || !(await select(owner.provider, id))) return
      if (
        window.location.pathname.startsWith('/agent') ||
        (window.location.pathname.startsWith('/project/') &&
          useChatMode.getState().mode === 'agent')
      )
        return
      const { threadId, mode } = useChatMode.getState()
      if (mode === 'agent' && threadId) {
        await navigate({ to: '/agent/$threadId', params: { threadId } })
      } else {
        await navigate(
          composerDestination('agent', null, 'new', undefined, true)
        )
      }
    }
  }

  const rows: DownloadRowProps[] = []
  for (const { id, registeredId, failure } of results) {
    const onUse =
      !failure &&
      (agentAction(id) ?? (registeredId && agentAction(registeredId)))
    if (!failure && !onUse) continue
    const engine = engineDownloadLabel(id)
    rows.push({
      id,
      name: engine?.name ?? id,
      kind: engine ? 'engine' : 'model',
      progress: 0,
      current: 0,
      total: 0,
      ...(failure
        ? {
            failure: failure.reason,
            onRetry: () => void retry(id, failure.target),
          }
        : { ready: true, onUse: onUse || undefined }),
      onCancel: () => dismissResult(id),
    })
  }
  return { rows, agentAction, error, busy }
}
