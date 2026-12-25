import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { createSafeUnlisten } from '@/lib/tauriEvent'

const ACTIVE_VISITS = 'atomic-github-star-active-visits'
const COUNTED_THIS_VISIT = 'atomic-github-star-counted'
const PROMPT_VISIT = 3
const PENDING = 'pending'
const DISMISSED = 'atomic-star-dismissed'

function isMainWindow() {
  return !isTauri() || getCurrentWebviewWindow().label === 'main'
}

// API activity can make the reminder eligible, but only a successful,
// visible conversation can consume it. Older builds wrote 3 on display.
export function claimStarPrompt() {
  if (document.hidden || !isMainWindow()) return false
  try {
    if (
      localStorage.getItem(DISMISSED) ||
      localStorage.getItem(ACTIVE_VISITS) !== PENDING
    )
      return false
    localStorage.setItem(ACTIVE_VISITS, String(PROMPT_VISIT))
    return true
  } catch {
    return false
  }
}

function recordActiveVisit() {
  try {
    if (localStorage.getItem(DISMISSED)) return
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
}

export function useGitHubStarPrompt(streaming: boolean, threadId = '') {
  const [activeThread, setActiveThread] = useState<string>()
  useEffect(() => {
    if (!streaming || !isMainWindow()) return
    const count = () => {
      if (document.hidden) return
      recordActiveVisit()
      try {
        const pending =
          localStorage.getItem(ACTIVE_VISITS) === PENDING &&
          !localStorage.getItem(DISMISSED)
        setActiveThread(pending ? threadId : undefined)
      } catch {
        // Storage is optional.
      }
    }
    count()
    document.addEventListener('visibilitychange', count)
    return () => document.removeEventListener('visibilitychange', count)
  }, [streaming, threadId])
  return !streaming && activeThread === threadId
}

export function useApiGitHubStarPrompt() {
  useEffect(() => {
    if (!isTauri() || !isMainWindow()) return
    let closed = false
    let detach: (() => Promise<void>) | undefined
    const onActivity = () => {
      if (!closed) recordActiveVisit()
    }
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
      void detach?.()
    }
  }, [])
}
