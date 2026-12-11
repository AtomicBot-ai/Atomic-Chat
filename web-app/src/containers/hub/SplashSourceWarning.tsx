import type { SplashBinding } from '@atomic-chat/core/contracts'
import { useTranslation } from '@/i18n/react-i18next-compat'

export function SplashSourceWarning({
  bindings,
  loading,
  error,
  included,
}: {
  bindings?: SplashBinding[]
  loading?: boolean
  error?: string
  included?: boolean
}) {
  const { t } = useTranslation()
  if (loading) return <p role="status" className="text-sm">{t('hub:splash.checkingRemoval')}</p>
  if (error) return <p role="alert" className="wrap-anywhere text-sm text-destructive">{error}</p>
  if (!bindings?.length) return null
  return (
    <div className="space-y-1 text-sm">
      <p>{t(included ? 'hub:splash.removeWithSource' : 'hub:splash.detachBeforeRemoving')}</p>
      <ul className="max-h-32 list-disc overflow-auto break-all pl-5">
        {bindings.map((binding) => <li key={JSON.stringify([binding.owner, binding.model_id, binding.variant_id])}>{binding.variant_id}</li>)}
      </ul>
    </div>
  )
}
