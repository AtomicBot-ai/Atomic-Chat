import { useEffect } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { showGitHubStarPrompt } from '@/components/GitHubStarPrompt'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { createSafeUnlisten } from '@/lib/tauriEvent'

const ACTIVE_VISITS = 'atomic-github-star-active-visits'
const COUNTED_THIS_VISIT = 'atomic-github-star-counted'
const PROMPT_VISIT = 3
const PENDING = 'pending'
type Translate = (key: string) => string

function isMainWindow() {
  return !isTauri() || getCurrentWebviewWindow().label === 'main'
}

// A pending third visit survives quitting to the tray or restarting before
// the window is visible. The numeric value 3 still means "already shown",
// including in profiles written before API activity counted.
function showPendingPrompt(t: Translate) {
  if (document.hidden) return
  try {
    if (localStorage.getItem(ACTIVE_VISITS) !== PENDING) return
    localStorage.setItem(ACTIVE_VISITS, String(PROMPT_VISIT))
  } catch {
    return
  }
  showGitHubStarPrompt(t)
}

function recordActiveVisit(t: Translate) {
  try {
    const stored = localStorage.getItem(ACTIVE_VISITS)
    const visits = Number(stored)
    if (visits >= PROMPT_VISIT) return
    if (stored !== PENDING && !sessionStorage.getItem(COUNTED_THIS_VISIT)) {
      const next = Number.isInteger(visits) && visits >= 0 ? visits + 1 : 1
      sessionStorage.setItem(COUNTED_THIS_VISIT, '1')
      localStorage.setItem(
        ACTIVE_VISITS,
        next === PROMPT_VISIT ? PENDING : String(next)
      )
    }
  } catch {
    return
  }
  showPendingPrompt(t)
}

export function useGitHubStarPrompt(streaming: boolean) {
  const { t } = useTranslation()
  useEffect(() => {
    if (!streaming || !isMainWindow()) return
    const showIfEligible = () => {
      if (!document.hidden) recordActiveVisit(t)
    }
    showIfEligible()
    document.addEventListener('visibilitychange', showIfEligible)
    return () =>
      document.removeEventListener('visibilitychange', showIfEligible)
  }, [streaming, t])
}

export function useApiGitHubStarPrompt() {
  const { t } = useTranslation()
  useEffect(() => {
    if (!isTauri() || !isMainWindow()) return
    let closed = false
    let detach: (() => Promise<void>) | undefined
    const onActivity = () => {
      if (!closed) recordActiveVisit(t)
    }
    const onVisible = () => showPendingPrompt(t)
    onVisible()
    document.addEventListener('visibilitychange', onVisible)
    // Subscribe before reading the process flag so an early request, or one
    // that finishes during setup, counts exactly once.
    void (async () => {
      const unlisten = createSafeUnlisten(
        await listen('local-api://model-request-served', onActivity)
      )
      if (closed) return void unlisten()
      detach = unlisten
      if (await invoke<boolean>('has_served_model_request')) onActivity()
    })().catch((error) =>
      console.debug('API activity signal unavailable', error)
    )
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', onVisible)
      void detach?.()
    }
  }, [t])
}
