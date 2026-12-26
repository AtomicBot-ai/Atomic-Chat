import { useEffect, useId } from 'react'
import { useBlocker, useRouterState } from '@tanstack/react-router'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPathActive } from '@/lib/navigation'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { useVideoGenerationStore } from '@/stores/video-generation-store'

function generationPage(pathname: string) {
  // All image workflows share the same gallery and running job.
  if (isPathActive(pathname, route.images.index, true)) return 'images'
  if (isPathActive(pathname, route.videos.index)) return 'videos'
}

export function LeaveGenerationDialog() {
  const { t } = useTranslation()
  const descriptionId = useId()
  const page = useRouterState({
    select: (state) => generationPage(state.location.pathname),
  })
  const images = useImageGenerationStore((state) => state.generating)
  const videos = useVideoGenerationStore((state) => state.generating)
  const generating =
    (page === 'images' && images) || (page === 'videos' && videos)
  const { status, reset, proceed } = useBlocker({
    disabled: !generating,
    enableBeforeUnload: false,
    withResolver: true,
    shouldBlockFn: ({ next }) => generationPage(next.pathname) !== page,
  })

  // If the job finishes while the question is open, stay with the result.
  useEffect(() => {
    if (!generating) reset?.()
  }, [generating, reset])

  return (
    <Dialog
      open={status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) reset?.()
      }}
    >
      <DialogContent showCloseButton={false} aria-describedby={descriptionId}>
        <DialogTitle>{t('common:leaveGeneration.title')}</DialogTitle>
        <DialogDescription>
          <span id={descriptionId}>{t('common:leaveGeneration.warning')}</span>
        </DialogDescription>
        <DialogFooter>
          <Button variant="secondary" onClick={reset}>
            {t('common:leaveGeneration.stay')}
          </Button>
          <Button onClick={proceed}>{t('common:leaveGeneration.leave')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
