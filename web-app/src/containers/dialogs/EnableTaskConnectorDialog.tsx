import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { MCPConnector } from '@/constants/mcp-connectors'
import { useAppState } from '@/hooks/useAppState'
import { useMCPServers, type MCPServerConfig } from '@/hooks/useMCPServers'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { MCPTool } from '@/types/completion'

export default function EnableTaskConnectorDialog({
  serverKey,
  connector,
  config,
  onEnabled,
  onClose,
}: {
  serverKey: string
  connector?: MCPConnector
  config: MCPServerConfig
  onEnabled: (tools: MCPTool[]) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const name = connector?.name ?? serverKey
  const cancelled = useRef(false)
  const [busy, setBusy] = useState<'login' | 'start'>()
  const [signIn, setSignIn] = useState(false)
  const [failed, setFailed] = useState(false)
  // Catalog branding can match a custom server by name alone. Only offer
  // browser login for the actual catalog endpoint.
  const loginUrl =
    connector?.auth === 'oauth' && config.url === connector.config.url
      ? config.url
      : undefined

  const enable = async () => {
    if (busy) return
    const mcp = serviceHub.mcp()
    const registry = useMCPServers.getState()
    const active = { ...config, active: true }
    setFailed(false)
    try {
      if (signIn && loginUrl) {
        setBusy('login')
        await mcp.mcpOauthLogin(serverKey, loginUrl)
        if (cancelled.current) return
        setSignIn(false)
      }
      setBusy('start')
      let serverTools: MCPTool[]
      try {
        await mcp.activateMCPServer(serverKey, active)
        // Keep task exclusions intact until the server actually supplies tools.
        const { tools } = await mcp.getToolsWithStatus()
        serverTools = tools.filter((tool) => tool.server === serverKey)
        if (!serverTools.length) throw new Error('No tools available')
        if (!config.active) {
          registry.editServer(serverKey, active)
          await registry.syncServers()
        }
        const app = useAppState.getState()
        app.updateTools(tools)
        app.updateMcpToolNames(tools.map((tool) => tool.name))
      } catch (reason) {
        if (!config.active) {
          // A failed start also registers the server for automatic restarts.
          if (registry.getServerConfig(serverKey) === active) {
            registry.editServer(serverKey, config)
          }
          await mcp.deactivateMCPServer(serverKey)
        }
        if (
          loginUrl &&
          /invalid_client|invalid_grant|sign-in expired|unauthorized|authorization required|\b401\b/i.test(
            String(reason)
          )
        ) {
          setSignIn(true)
          return
        }
        throw reason
      }
      onEnabled(serverTools)
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setBusy(undefined)
    }
  }

  const close = () => {
    if (busy === 'start') return
    if (busy === 'login') {
      cancelled.current = true
      void serviceHub
        .mcp()
        .mcpOauthCancel()
        .catch(() => {})
    }
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        showCloseButton={false}
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {t('common:taskTools.enableTitle', { name })}
          </DialogTitle>
          <DialogDescription>
            {t('common:taskTools.enableScope')}
          </DialogDescription>
        </DialogHeader>
        {(failed || signIn) && (
          <p role="alert" className="text-sm wrap-anywhere">
            {failed
              ? t(
                  signIn
                    ? 'mcp-connectors:oauth.failed'
                    : 'mcp-connectors:activation.failed',
                  { name }
                )
              : t('common:taskTools.signInAgain', { name })}
          </p>
        )}
        <DialogFooter>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy === 'start'}
            onClick={close}
          >
            {t('common:cancel')}
          </Button>
          <Button
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => void enable()}
          >
            {t(
              busy
                ? 'common:connectorsMenu.connecting'
                : signIn
                  ? 'mcp-connectors:oauth.signIn'
                  : failed
                    ? 'common:retry'
                    : 'common:taskTools.enable'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
