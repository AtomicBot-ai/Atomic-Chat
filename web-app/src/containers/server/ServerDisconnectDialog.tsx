import { invoke } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { IntegrationAgent } from '@/constants/integrations'
import { useServerSetup } from '@/hooks/useServerSetup'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useLaunchStore } from '@/stores/launch-store'

export type DisconnectTarget = { agent: IntegrationAgent } | { endpoint: true }

export function ServerDisconnectDialog({
  target,
  onClose,
}: {
  target: DisconnectTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const agent = target && 'agent' in target ? target.agent : null
  const name = agent?.name ?? t('api:connected.endpoint')

  const confirm = async () => {
    if (!target || inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      const setup = useServerSetup.getState()
      if (agent) {
        // Manually configured editors only have a record in Atomic Chat.
        if (agent.configurable) {
          await invoke('disconnect_agent', { agentId: agent.id })
        }
        setup.forgetAgent(agent.id)
        useLaunchStore.setState((state) => {
          const opened = { ...state.opened }
          const connected = { ...state.connected }
          delete opened[agent.id]
          delete connected[agent.id]
          return { opened, connected }
        })
      } else {
        setup.forgetEndpoint()
      }
      onClose()
    } catch (error) {
      toast.error(t('api:connected.disconnectFailed', { name }), {
        description: error instanceof Error ? error.message : String(error),
        duration: 15000,
      })
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !inFlight.current) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('api:connected.disconnectTitle', { name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              agent?.configurable
                ? 'api:connected.disconnectHint'
                : 'api:connected.forgetHint'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {t('api:connected.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            aria-busy={pending}
            onClick={() => void confirm()}
          >
            {t('api:connected.disconnectAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
