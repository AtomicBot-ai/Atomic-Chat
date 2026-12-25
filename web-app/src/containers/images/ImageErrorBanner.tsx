import { memo } from 'react'
import { Button } from '@/components/ui/button'
import { MediaNotice } from '@/containers/images/MediaNotice'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  describeDiffusionError,
  errorActionLabelKey,
  type DiffusionErrorAction,
} from '@/lib/diffusion/errors'
import type { DiffusionError } from '@/services/diffusion/types'

type ImageErrorBannerProps = {
  error: DiffusionError | null
  onAction: (action: DiffusionErrorAction) => void
  onDismiss: () => void
  /** Label keys for actions that mean something else on this page. */
  actionLabelKeys?: Partial<Record<DiffusionErrorAction, string>>
  /** Title and body keys for codes that mean something else on this page (a clip, not a picture). */
  copyKeys?: Partial<
    Record<DiffusionError['code'], { titleKey: string; bodyKey: string }>
  >
  /** Values the copy may name: the frames, seconds and size of the clip that failed. */
  copyValues?: Record<string, string | number>
}

/**
 * The one place a native error is shown on the Images page.
 *
 * Routes through `describeDiffusionError`, so every code gets a title, a
 * body and the action that actually fixes it — OOM offers a smaller size and
 * a smaller quant, a missing engine offers Install — instead of a toast with
 * the raw message. Technical details stay in logs; the main surface only
 * explains the recovery.
 */
export const ImageErrorBanner = memo(function ImageErrorBanner({
  error,
  onAction,
  onDismiss,
  actionLabelKeys,
  copyKeys,
  copyValues,
}: ImageErrorBannerProps) {
  const { t } = useTranslation()
  if (!error) return null
  const described = describeDiffusionError(error.code)
  const copy = copyKeys?.[error.code] ?? described
  const labelKey = (action: DiffusionErrorAction) =>
    actionLabelKeys?.[action] ?? errorActionLabelKey(action)

  return (
    <MediaNotice
      tone="error"
      data-testid="image-error-banner"
      title={t(copy.titleKey, copyValues)}
      description={t(copy.bodyKey, copyValues)}
      dismiss={{ label: t('common:close'), onClick: onDismiss }}
      actions={
        (described.action || described.secondaryAction) && (
          <>
            {described.action && (
              <Button
                type="button"
                size="xs"
                onClick={() =>
                  onAction(described.action as DiffusionErrorAction)
                }
              >
                {t(labelKey(described.action))}
              </Button>
            )}
            {described.secondaryAction && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  onAction(described.secondaryAction as DiffusionErrorAction)
                }
              >
                {t(labelKey(described.secondaryAction))}
              </Button>
            )}
          </>
        )
      }
    />
  )
})

export default ImageErrorBanner
