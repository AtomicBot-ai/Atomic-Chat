import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowUpRight, Github, X } from '@/components/icons/lucide'
import { getServiceHub } from '@/hooks/useServiceHub'
import { claimStarPrompt } from '@/hooks/useGitHubStarPrompt'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import './GitHubStarPrompt.css'

const REPOSITORY_URL = 'https://github.com/AtomicBot-ai/Atomic-Chat'
const overlays =
  'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'

export function GitHubStarPrompt() {
  const { t } = useTranslation()
  const anchor = useRef<HTMLDivElement>(null)
  const [claimed, setClaimed] = useState(false)
  useEffect(() => {
    const node = anchor.current
    if (!node || claimed) return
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
      if (!claimStarPrompt()) return
      setClaimed(true)
      toast.custom((id) => <StarCard id={id} t={t} />, {
        id: 'atomic-github-star',
        duration: 12_000,
        style: {
          background: 'transparent',
          padding: 0,
          width: 'min(356px, calc(100vw - 32px))',
        },
      })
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
  }, [claimed, t])
  return claimed ? null : <div ref={anchor} className="min-w-0" />
}

function StarCard({
  id,
  t,
}: {
  id: string | number
  t: (key: string) => string
}) {
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !document.querySelector(overlays)
      )
        toast.dismiss(id)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [id])
  return (
    <aside className="flex overflow-hidden wrap-anywhere rounded-2xl border border-black/10 bg-[#fffefa] font-sans text-[#182723] shadow-lg dark:border-white/15 dark:bg-[#202924] dark:text-[#f1f3eb]">
      <div className="github-star-art" aria-hidden="true">
        <span className="github-star-orbit" />
        <span className="github-star-gem" />
      </div>
      <div className="relative min-w-0 flex-1 p-4">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('common:close')}
          className="absolute top-1.5 right-1.5 text-current/65 hover:bg-black/5 dark:hover:bg-white/10"
          onClick={() => toast.dismiss(id)}
        >
          <X aria-hidden="true" />
        </Button>
        <p className="pe-5 text-base leading-tight font-semibold tracking-tight">
          {t('chat:githubStar.title')}
        </p>
        <p className="mt-1.5 text-sm leading-snug text-[#4c5d54] dark:text-[#c0cdc3]">
          {t('chat:githubStar.description')}
        </p>
        <Button
          type="button"
          className="mt-3 h-auto min-h-8 max-w-full gap-1.5 rounded-lg bg-[#19392d] px-3 py-1.5 text-start text-sm leading-tight whitespace-normal text-white hover:bg-[#264e3e] dark:bg-[#c1e9d7] dark:text-[#163528] dark:hover:bg-[#d2efdf]"
          onClick={() => {
            toast.dismiss(id)
            void getServiceHub()
              .opener()
              .open(REPOSITORY_URL)
              .catch(() => {
                window.open(REPOSITORY_URL, '_blank', 'noopener,noreferrer')
              })
          }}
        >
          <Github aria-hidden="true" />
          <span className="min-w-0">{t('chat:githubStar.action')}</span>
          <ArrowUpRight aria-hidden="true" className="size-3 opacity-75" />
        </Button>
      </div>
    </aside>
  )
}
