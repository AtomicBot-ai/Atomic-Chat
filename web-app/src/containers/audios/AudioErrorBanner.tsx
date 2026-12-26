import { memo } from 'react'
import { Button } from '@/components/ui/button'
import { MediaNotice } from '@/containers/images/MediaNotice'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { describeAudioError, type AudioErrorAction } from '@/lib/audio/errors'
import type { AudioErrorBody } from '@/services/audio/types'

type AudioErrorBannerProps = {
  error: AudioErrorBody | null
  onAction: (action: AudioErrorAction) => void
  onDismiss: () => void
}

/**
 * The one place a job or load failure is shown on the Audios page: a plain
 * title and body for every code, and the action that fixes it. The engine's own
 * words appear only for what it refused, the one case they explain.
 */
export const AudioErrorBanner = memo(function AudioErrorBanner({
  error,
  onAction,
  onDismiss,
}: AudioErrorBannerProps) {
  const { t } = useTranslation()
  if (!error) return null
  const described = describeAudioError(error.code)
  const { action } = described

  return (
    <MediaNotice
      tone="error"
      data-testid="audio-error-banner"
      data-code={error.code}
      title={t(described.titleKey)}
      description={t(described.bodyKey)}
      dismiss={{ label: t('common:close'), onClick: onDismiss }}
      actions={
        action && (
          <Button type="button" size="xs" onClick={() => onAction(action)}>
            {t(`audios:errors.actions.${action}`)}
          </Button>
        )
      }
    >
      {described.showsDetails && error.details && (
        <details className="pt-1.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {t('chat:turnRecovery.details')}
          </summary>
          <pre className="mt-1.5 max-h-44 overflow-auto rounded-xl bg-foreground/5 px-3 py-2 wrap-anywhere whitespace-pre-wrap">
            {error.details}
          </pre>
        </details>
      )}
    </MediaNotice>
  )
})
