import { useState } from 'react'
import { dismissResult } from '@/hooks/useDownloadResults'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { canUseAgentModel } from '@/lib/pi/agent-model'
import { describeModelLoadFailure, switchToModel } from '@/utils/switchModel'

export function useAgentModelSelection(updateCurrentThread = true) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function select(providerName: string, modelId: string) {
    const available = () => {
      const provider = useModelProvider
        .getState()
        .getProviderByName(providerName)
      return canUseAgentModel(
        provider,
        provider?.models.find((m) => m.id === modelId)
      )
    }
    setError('')
    if (!available()) {
      setError(t('hub:agent.unavailable'))
      return false
    }
    setBusy(true)
    try {
      await switchToModel({
        providerName,
        modelId,
        serviceHub,
        updateCurrentThread,
      })
      const { selectedModel, selectedProvider } = useModelProvider.getState()
      if (
        selectedProvider !== providerName ||
        selectedModel?.id !== modelId ||
        !available()
      ) {
        setError(t('hub:agent.unavailable'))
        return false
      }
      dismissResult(modelId)
      return true
    } catch (reason) {
      const failure = describeModelLoadFailure(reason, providerName)
      setError(failure.title + ' ' + failure.description)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, select }
}
