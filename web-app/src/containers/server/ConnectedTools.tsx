import { openUrl } from '@tauri-apps/plugin-opener'
import { LoaderCircle, Network } from '@/components/icons/lucide'
import { useRef, useState } from 'react'
import {
  INTEGRATION_AGENTS,
  type IntegrationAgent,
} from '@/constants/integrations'
import { AgentIcon } from '@/containers/AgentIcon'
import { StatusDot } from '@/containers/api/ApiStatusIndicators'
import { useAgentActions } from '@/hooks/useAgentActions'
import { useAgentStatus } from '@/hooks/useAgentStatus'
import { useAppState } from '@/hooks/useAppState'
import { useServerSetup, type SetupGuideEntry } from '@/hooks/useServerSetup'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { AgentState } from '@/lib/agent-status'
import { useLaunchStore } from '@/stores/launch-store'

import { ServerButton } from './ServerPageParts'
import { ServerSetupGuide } from './ServerSetupGuide'
import {
  ServerDisconnectDialog,
  type DisconnectTarget,
} from './ServerDisconnectDialog'

/** A listed tool's state, as this list words it. */
const STATE_LABEL: Record<AgentState, string> = {
  not_installed: 'api:connected.notInstalled',
  installed: 'api:connected.ready',
  app_missing: 'api:connected.appMissing',
  configured: 'api:connected.ready',
  opened: 'api:connected.opened',
  connected: 'api:connected.connected',
}

/**
 * Server → Connections, "Connected tools": what was set up through Atomic
 * Chat to use this server, and where each stands: ready, opened by Atomic
 * Chat, connected once the server saw a request from it — or missing from
 * this computer (ZCode links to its download then). Connect opens a tool
 * again (starting the server first), as its card on Overview does; one
 * still running in the terminal Atomic Chat opened comes forward instead.
 * Disconnect asks first: for a tool whose config Atomic Chat writes it
 * undoes that setup (`disconnect_agent`) and the row goes only once it has;
 * an editor set up by hand only leaves the list.
 */
export function ConnectedTools() {
  const { t } = useTranslation()
  const configured = useServerSetup((state) => state.configuredAgents)
  const endpointConfigured = useServerSetup((state) => state.endpointConfigured)
  const running = useAppState((state) => state.serverStatus === 'running')
  const phase = useLaunchStore((state) => state.phase)
  const { connect } = useAgentActions()
  const statusOf = useAgentStatus()
  const [disconnecting, setDisconnecting] = useState<DisconnectTarget | null>(
    null
  )
  const [guide, setGuide] = useState<SetupGuideEntry | null>(null)
  const addConnectionButton = useRef<HTMLButtonElement>(null)

  const closeAddConnection = () => {
    setGuide(null)
    addConnectionButton.current?.focus()
  }

  const tools = configured.flatMap(({ id }) =>
    INTEGRATION_AGENTS.filter((agent) => agent.id === id)
  )
  const rowState = (agent: IntegrationAgent) => {
    const status = statusOf(agent)
    // Missing stays visible with the server stopped: starting it will not help.
    if (
      !running &&
      status.state !== 'app_missing' &&
      status.state !== 'not_installed'
    )
      return { ...status, label: t('api:connected.serverStopped') }
    return { ...status, label: t(STATE_LABEL[status.state]) }
  }

  return (
    <section className="sp-panel" aria-label={t('api:connected.title')}>
      <div className="sp-row">
        <h2>{t('api:connected.title')}</h2>
        <ServerButton
          ref={addConnectionButton}
          aria-expanded={guide !== null}
          onClick={() => setGuide((current) => current ?? { path: 'choose' })}
        >
          {t('api:connected.add')}
        </ServerButton>
      </div>
      {tools.map((agent) => {
        const row = rowState(agent)
        return (
          <div className="sp-connection" key={agent.id}>
            <span className="sp-agent-icon" aria-hidden="true">
              <AgentIcon agent={agent} />
            </span>
            <strong>{agent.name}</strong>
            <span className="sp-status">
              <StatusDot tone={row.tone} />
              {row.label}
            </span>
            <span className="sp-connection-actions">
              {row.state === 'app_missing' && (
                <ServerButton
                  aria-label={t('api:agents.downloadAgent', {
                    name: agent.name,
                  })}
                  onClick={() =>
                    void openUrl(agent.downloadUrl ?? agent.docsUrl)
                  }
                >
                  {t('api:agents.download')}
                </ServerButton>
              )}
              <ServerButton
                aria-label={t('api:connected.connectAgent', {
                  name: agent.name,
                })}
                disabled={phase[agent.id] !== undefined}
                onClick={() => void connect(agent)}
              >
                {phase[agent.id] && (
                  <LoaderCircle
                    size={14}
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                )}
                {t('api:connected.connect')}
              </ServerButton>
              <ServerButton
                aria-label={
                  agent.configurable
                    ? t('api:connected.disconnect', { name: agent.name })
                    : t('api:connected.forget', { name: agent.name })
                }
                onClick={() => setDisconnecting({ agent })}
              >
                {t('api:connected.disconnectAction')}
              </ServerButton>
            </span>
          </div>
        )
      })}
      {endpointConfigured && (
        <div className="sp-connection">
          <Network size={22} aria-hidden="true" />
          <strong>{t('api:connected.endpoint')}</strong>
          <span className="sp-status">
            <StatusDot tone={running ? 'ready' : 'idle'} />
            {running
              ? t('api:connected.ready')
              : t('api:connected.serverStopped')}
          </span>
          <span className="sp-connection-actions">
            <ServerButton
              aria-label={t('api:connected.forget', {
                name: t('api:connected.endpoint'),
              })}
              onClick={() => setDisconnecting({ endpoint: true })}
            >
              {t('api:connected.disconnectAction')}
            </ServerButton>
          </span>
        </div>
      )}
      {tools.length === 0 && !endpointConfigured && (
        <p>{t('api:connected.empty')}</p>
      )}

      {guide && <ServerSetupGuide entry={guide} onClose={closeAddConnection} />}

      <ServerDisconnectDialog
        target={disconnecting}
        onClose={() => setDisconnecting(null)}
      />
    </section>
  )
}
