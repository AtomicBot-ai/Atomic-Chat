import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Github, X } from '@/components/icons/lucide'
import { getServiceHub } from '@/hooks/useServiceHub'
import { claimStarPrompt } from '@/hooks/useGitHubStarPrompt'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'

const REPOSITORY_URL = 'https://github.com/AtomicBot-ai/Atomic-Chat'
const overlays =
  'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'

export function GitHubStarPrompt() {
  const { t } = useTranslation()
  const anchor = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'pending' | 'shown' | 'closed'>('pending')
  useEffect(() => {
    const node = anchor.current
    if (!node || state !== 'pending') return
    let visible = false
    const reveal = () => {
      if (
        !visible ||
        node.clientWidth < 260 ||
        window.innerHeight < 400 ||
        document.hidden ||
        document.querySelector(overlays)
      )
        return
      if (claimStarPrompt()) setState('shown')
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      reveal()
    })
    observer.observe(node)
    // A portal (for example an approval dialog) can close without resizing
    // the conversation or changing the anchor's intersection.
    const portals = new MutationObserver(reveal)
    portals.observe(document.body, { childList: true })
    const resize = new ResizeObserver(reveal)
    resize.observe(node)
    document.addEventListener('visibilitychange', reveal)
    window.addEventListener('resize', reveal)
    return () => {
      observer.disconnect()
      portals.disconnect()
      resize.disconnect()
      document.removeEventListener('visibilitychange', reveal)
      window.removeEventListener('resize', reveal)
    }
  }, [state])
  useEffect(() => {
    if (state !== 'shown') return
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !document.querySelector(overlays)
      )
        setState('closed')
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [state])
  if (state === 'closed') return null
  return (
    <div ref={anchor} className="min-w-0">
      {state === 'shown' && (
        <aside className="flex items-center gap-1 text-muted-foreground">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-w-0"
            onClick={() => {
              setState('closed')
              void getServiceHub()
                .opener()
                .open(REPOSITORY_URL)
                .catch(() => {
                  window.open(REPOSITORY_URL, '_blank', 'noopener,noreferrer')
                })
            }}
          >
            <Github aria-hidden />
            <span className="truncate">{t('chat:githubStar.action')}</span>
            <ArrowUpRight aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('common:close')}
            onClick={() => setState('closed')}
          >
            <X aria-hidden />
          </Button>
        </aside>
      )}
    </div>
  )
}
