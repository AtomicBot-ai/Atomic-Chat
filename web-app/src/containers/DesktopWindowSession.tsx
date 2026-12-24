import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppState } from '@/hooks/useAppState'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { APP_SHUTTING_DOWN_EVENT } from '@/lib/app-shutdown'
import { homeFor, useChatMode } from '@/lib/pi/navigation'
import { useConversationLayout } from '@/stores/conversation-layout-store'
import { turnOffLocalApiServer } from '@/utils/turnOffLocalApiServer'

function clearTabs() {
  if (useInterfaceSettings.getState().keepTabsOnClose) return false
  useConversationLayout.getState().clearTabs()
  useChatMode.setState({ threadId: undefined, otherThreadId: undefined })
  return true
}

/** Mounted only in the main window. The shell still owns shutdown and cleanup. */
export function DesktopWindowSession() {
  const router = useRouter()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [suppress, setSuppress] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let disposed = false
    const detach: Array<() => void> = []
    let previous: boolean | undefined
    const sync = () => {
      const status = useAppState.getState().serverStatus
      // Keep the guard armed during a stop until it succeeds or fails.
      const enabled =
        useInterfaceSettings.getState().confirmQuit &&
        (status === 'running' || (status === 'pending' && previous === true))
      if (enabled === previous) return
      previous = enabled
      void invoke('set_quit_confirmation', { enabled }).catch((error) => {
        previous = undefined
        console.warn('Cannot update quit confirmation', error)
      })
    }
    const register = async () => {
      const stop = await listen('atomic-confirm-quit', () => setOpen(true))
      if (disposed) return stop()
      detach.push(
        stop,
        useAppState.subscribe(sync),
        useInterfaceSettings.subscribe(sync)
      )
      sync()
    }
    void register().catch((error) =>
      console.warn('Cannot watch quit requests', error)
    )
    const hidden = listen('atomic-window-hidden', () => {
      if (!clearTabs()) return
      if (/^\/(threads|agent)\//.test(router.state.location.pathname)) {
        void router.navigate({
          to: homeFor(useChatMode.getState().mode),
          replace: true,
        })
      }
    })
    const quitting = listen(APP_SHUTTING_DOWN_EVENT, clearTabs)
    return () => {
      disposed = true
      detach.forEach((stop) => stop())
      void hidden.then((stop) => stop())
      void quitting.then((stop) => stop())
      void invoke('set_quit_confirmation', { enabled: false })
    }
  }, [router])

  const answer = async (quit: boolean) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      if (quit && useAppState.getState().serverStatus !== 'stopped') {
        await turnOffLocalApiServer()
      }
      if (quit && suppress)
        useInterfaceSettings.getState().setConfirmQuit(false)
      await invoke('answer_quit_confirmation', { quit })
      setOpen(false)
      setSuppress(false)
    } catch (error) {
      console.warn('Could not complete the quit request', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) void answer(false)
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogTitle>{t('settings:interface.quitQuestion')}</DialogTitle>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={suppress}
            disabled={busy}
            onChange={(event) => setSuppress(event.target.checked)}
          />
          {t('settings:interface.quitSuppress')}
        </label>
        {failed && <p role="alert">{t('settings:interface.quitStopFailed')}</p>}
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void answer(false)}
          >
            {t('common:cancel')}
          </Button>
          <Button disabled={busy} onClick={() => void answer(true)}>
            {t('settings:interface.quitAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
