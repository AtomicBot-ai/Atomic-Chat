import { useEffect } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { toast } from 'sonner'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'

const ACTIVE_VISITS = 'atomic-github-star-active-visits'
const COUNTED_THIS_VISIT = 'atomic-github-star-counted'
const PROMPT_VISIT = 3
const REPOSITORY_URL = 'https://github.com/AtomicBot-ai/Atomic-Chat'

function claimStarPrompt(): boolean {
  // Detached chat windows share the profile, but have their own sessionStorage.
  if (isTauri() && getCurrentWebviewWindow().label !== 'main') return false
  try {
    if (sessionStorage.getItem(COUNTED_THIS_VISIT)) return false
    const visits = Number(localStorage.getItem(ACTIVE_VISITS))
    if (visits >= PROMPT_VISIT) return false
    const next = Number.isInteger(visits) && visits >= 0 ? visits + 1 : 1
    sessionStorage.setItem(COUNTED_THIS_VISIT, '1')
    localStorage.setItem(ACTIVE_VISITS, String(next))
    return next === PROMPT_VISIT
  } catch {
    // Skip the prompt if this profile cannot remember showing it.
    return false
  }
}

export function useGitHubStarPrompt(streaming: boolean) {
  const { t } = useTranslation()
  useEffect(() => {
    if (!streaming) return
    const showIfEligible = () => {
      if (document.hidden || !claimStarPrompt()) return
      toast(t('chat:githubStar.title'), {
        duration: 12_000,
        closeButton: true,
        action: {
          label: t('chat:githubStar.action'),
          onClick: () => {
            void getServiceHub()
              .opener()
              .open(REPOSITORY_URL)
              .catch(() => {
                window.open(REPOSITORY_URL, '_blank', 'noopener,noreferrer')
              })
          },
        },
      })
    }
    showIfEligible()
    document.addEventListener('visibilitychange', showIfEligible)
    return () =>
      document.removeEventListener('visibilitychange', showIfEligible)
  }, [streaming, t])
}
