import { ArrowUpRight, Github, X } from 'lucide-react'
import { toast } from 'sonner'
import { getServiceHub } from '@/hooks/useServiceHub'
import { Button } from '@/components/ui/button'
import './GitHubStarPrompt.css'

const REPOSITORY_URL = 'https://github.com/AtomicBot-ai/Atomic-Chat'

export function showGitHubStarPrompt(t: (key: string) => string) {
  return toast.custom(
    (id) => (
      <div className="flex overflow-hidden rounded-2xl border border-black/10 bg-[#fffefa] font-sans text-[#182723] shadow-lg dark:border-white/15 dark:bg-[#202924] dark:text-[#f1f3eb]">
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
      </div>
    ),
    {
      id: 'atomic-github-star',
      duration: 12_000,
      style: {
        background: 'transparent',
        padding: 0,
        width: 'min(356px, calc(100vw - 32px))',
      },
    }
  )
}
