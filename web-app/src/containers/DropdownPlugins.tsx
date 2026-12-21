import React, { memo, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { IconSearch, IconLoader2, IconSettings } from '@tabler/icons-react'
import { toast } from 'sonner'
import { ChevronRight } from 'lucide-react'
import { Arrow as DropdownArrow } from '@radix-ui/react-dropdown-menu'
import { ComposerMenuPointer } from '@/components/ComposerMenuPointer'
import { useIsMobile } from '@/hooks/use-mobile'

import {
  Collapsible,
  CollapsibleContent,
  collapsiblePanelAnimation,
} from '@/components/ui/collapsible'
import {
  DropDrawer,
  DropDrawerContent,
  DropDrawerGroup,
  DropDrawerItem,
  DropDrawerLabel,
  DropDrawerSeparator,
  DropDrawerTrigger,
} from '@/components/ui/dropdrawer'
import { Switch } from '@/components/ui/switch'

import { ServerIcon } from '@/containers/connectors/ServerIcon'
import ConnectorToolsDialog, {
  type ConnectorToolsScope,
} from '@/containers/dialogs/ConnectorToolsDialog'
import {
  BROWSER_SERVER_KEYS,
  MCP_CONNECTORS,
  FILESYSTEM_SERVER_KEY,
  SYSTEM_SERVER_KEYS,
  findInstalledServer,
  type MCPConnector,
} from '@/constants/mcp-connectors'
import { route } from '@/constants/routes'
import { useAppState } from '@/hooks/useAppState'
import { useAgentMode } from '@/hooks/useAgentMode'
import {
  usePackageSelection,
  loadInstalled,
  selectedPackageIds,
  rememberCatalogOrigin,
  usablePackage,
  usePiPackages,
} from '@/stores/pi-packages'
import { useMCPServerStatuses } from '@/hooks/useMCPServerStatuses'
import { effectiveMcpStatus } from '@/lib/mcp-effective-status'
import { useMCPServerToggle } from '@/hooks/useMCPServerToggle'
import { useMCPServers, type MCPServerConfig } from '@/hooks/useMCPServers'
import { useThreads } from '@/hooks/useThreads'
import { createToolKey, useToolAvailable } from '@/hooks/useToolAvailable'
import {
  connectorBlock,
  useComposerSecureEnvironment,
  type ConnectorBlock,
} from '@/hooks/useSecureEnvironments'
import { isWebSearchServer } from '@/lib/web-search'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import { formatTokenCount, type ServerToolCost } from '@/lib/tool-cost'
import type { AgentSkill } from '@/services/agent/skills'
import type { MCPTool } from '@/types/completion'

function visibleInToolsMenu(server: string, agent: boolean) {
  return (
    !BROWSER_SERVER_KEYS.includes(server) &&
    (agent
      ? server !== FILESYSTEM_SERVER_KEY
      : !SYSTEM_SERVER_KEYS.includes(server))
  )
}

interface DropdownPluginsProps {
  // (isOpen, connectors whose tools ride this chat, connected connectors) -> trigger
  children: (
    isOpen: boolean,
    sentConnectors: number,
    activeConnectors: number
  ) => React.ReactNode
  packageScope?: string
  agent?: boolean
  initialMessage?: boolean
  // A project page's composer: that project's secure policy applies.
  projectId?: string
  onOpenChange?: (isOpen: boolean) => void
  /**
   * Installed skills, owned by the composer so the slash menu and this menu
   * read the same list. Left out where skills don't exist (the web build),
   * which drops the Skills section entirely.
   */
  skills?: AgentSkill[]
  skillsLoading?: boolean
  onToggleSkill?: (name: string, enabled: boolean) => void
}

type ConnectorEntry = {
  key: string
  connector?: MCPConnector
  config?: MCPServerConfig
  active: boolean
  tools: MCPTool[]
}

/** Collapsible section head: chevron, label, and how many rows are on. */
function SectionHeader({
  label,
  open,
  count = 0,
  onToggle,
}: {
  label: string
  open: boolean
  count?: number
  onToggle: () => void
}) {
  return (
    <DropDrawerItem
      aria-expanded={open}
      className="py-2"
      // The toggle rides on the click, not on the menu's select event: a menu
      // item runs its select through `onClick`, so preventing the default
      // there (which is what keeps the menu — and on mobile the drawer — open)
      // also cancels the select. One handler does both jobs.
      onClick={(e) => {
        e.preventDefault()
        onToggle()
      }}
      icon={
        count > 0 ? (
          <span className="text-xs text-muted-foreground inline-flex items-center border px-1 rounded-sm">
            {count}
          </span>
        ) : undefined
      }
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out',
            open && 'rotate-90'
          )}
        />
        <span className="truncate text-sm font-medium">{label}</span>
      </div>
    </DropDrawerItem>
  )
}

/**
 * Plugins menu for the composer: connectors and skills, one collapsible
 * section each — the same grouping the sidebar uses, so "what is plugged into
 * the model" is one place in both.
 *
 * Every row is a switch over the whole thing: the connector's switch starts
 * or stops its server, a skill's flips the same flag the skills page and the
 * `/` menu read. Single tools, and the per-chat on/off of a connector, live
 * one step deeper — the row's settings button opens `ConnectorToolsDialog`
 * for this chat — and the row reports "k of N tools" so a half-off connector
 * is visible from here.
 */
export default memo(function DropdownPlugins({
  children,
  agent = false,
  packageScope,
  initialMessage = false,
  projectId,
  onOpenChange,
  skills,
  skillsLoading = false,
  onToggleSkill,
}: DropdownPluginsProps) {
  const isMobile = useIsMobile()
  const [isOpen, setIsOpen] = useState(false)
  const [packagesOpen, setPackagesOpen] = useState(false)
  // Connectors open on arrival — that is the row people came for. Skills stay
  // shut so a long list doesn't bury them.
  const [connectorsOpen, setConnectorsOpen] = useState(true)
  const [skillsOpen, setSkillsOpen] = useState(false)
  // Connector whose tools dialog is open. The menu closes first: a dialog
  // over a modal menu fights it for focus and pointer events.
  const [toolsDialogKey, setToolsDialogKey] = useState<string | null>(null)
  // Set on the click that closes the menu for the dialog; read by the menu's
  // unmount focus handler, which runs before state from that click lands.
  const openingToolsDialog = useRef(false)
  const { t } = useTranslation()
  const navigate = useNavigate()
  const installed = usePiPackages((s) => s.installed)
  const ids = usePackageSelection(
    (s) => selectedPackageIds(s, packageScope ?? '')
  )
  const planning = useAgentMode((s) => s.planModes[packageScope ?? ''])
  React.useEffect(() => {
    if (agent && isOpen && IS_TAURI) void loadInstalled(true)
  }, [agent, isOpen])

  const allTools = useAppState((state) => state.tools)
  const mcpServers = useMCPServers((state) => state.mcpServers)
  const { statusByName } = useMCPServerStatuses()
  const { toggleServer, isServerPending } = useMCPServerToggle({
    initialMessage,
  })

  const tools = useMemo(
    () => allTools.filter((tool) => visibleInToolsMenu(tool.server, agent)),
    [allTools, agent]
  )

  const { getCurrentThread } = useThreads()
  const currentThread = getCurrentThread()
  const costThreadKey = initialMessage ? '' : (currentThread?.id ?? '')
  // What the tool definitions cost per connector on the last request build
  // (see `CustomChatTransport.refreshTools`); index page reads the '' slot.
  const toolCost = useAppState((state) => state.toolCostReports[costThreadKey])
  const costByServer = useMemo(() => {
    const map = new Map<string, ServerToolCost>()
    for (const entry of toolCost?.perServer ?? []) map.set(entry.server, entry)
    return map
  }, [toolCost])
  // Connectors switched off for this chat only.
  const mutedServers = useToolAvailable((state) =>
    initialMessage
      ? state.defaultMutedServers
      : (state.mutedServers[currentThread?.id ?? ''] ??
        state.defaultMutedServers)
  )
  // Single tools switched off in this scope (see `ConnectorToolsDialog`).
  const disabledToolKeys = useToolAvailable((state) =>
    initialMessage
      ? state.defaultDisabledTools
      : (state.disabledTools[currentThread?.id ?? ''] ??
        state.defaultDisabledTools)
  )
  const disabledTools = useMemo(
    () => new Set(disabledToolKeys),
    [disabledToolKeys]
  )
  const toolsScope: ConnectorToolsScope =
    initialMessage || !currentThread?.id
      ? { kind: 'default' }
      : { kind: 'thread', threadId: currentThread.id }

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    onOpenChange?.(open)
  }

  const connectorByServerKey = useMemo(() => {
    const map = new Map<string, MCPConnector>()
    for (const connector of MCP_CONNECTORS) {
      const hit = findInstalledServer(connector, mcpServers)
      if (hit) map.set(hit.key, connector)
    }
    return map
  }, [mcpServers])

  const toolsByServer = useMemo(() => {
    return tools.reduce(
      (acc, tool) => {
        if (!acc[tool.server]) acc[tool.server] = []
        acc[tool.server].push(tool)
        return acc
      },
      {} as Record<string, MCPTool[]>
    )
  }, [tools])

  // Configured servers first (their stored order), then anything that only
  // shows up as a running tool source — an extension-provided server, say.
  const entries = useMemo<ConnectorEntry[]>(() => {
    const configured = Object.entries(mcpServers)
      .filter(([key]) => visibleInToolsMenu(key, agent))
      .map(([key, config]) => ({
        key,
        connector: connectorByServerKey.get(key),
        config,
        active: Boolean(config.active),
        tools: toolsByServer[key] ?? [],
      }))
    const known = new Set(configured.map((entry) => entry.key))
    const extra = Object.keys(toolsByServer)
      .filter((server) => !known.has(server))
      .map((server) => ({
        key: server,
        connector: connectorByServerKey.get(server),
        config: undefined,
        active: true,
        tools: toolsByServer[server],
      }))
    return [...configured, ...extra]
  }, [agent, connectorByServerKey, mcpServers, toolsByServer])

  // A secure project keeps the connectors it does not list (and web search
  // while its internet is off) out of its chats; the chat drops their tools.
  const secure = useComposerSecureEnvironment(initialMessage, projectId)
  const blockOf = (entry: ConnectorEntry): ConnectorBlock =>
    connectorBlock(
      secure,
      entry.key,
      Boolean(entry.config && isWebSearchServer(entry.key, entry.config))
    )

  const activeConnectors = entries.filter((entry) => entry.active).length
  // Connectors whose tools actually ride this chat's requests.
  const sentConnectors = entries.filter(
    (entry) =>
      entry.active && !mutedServers.includes(entry.key) && !blockOf(entry)
  ).length

  const goToConnectors = () => {
    navigate({ to: route.connectors.index })
  }

  const goToSkills = () => {
    navigate({ to: route.skills.index })
  }

  // Counts what the model can actually reach: a skill that is switched on but
  // broken or wrong-platform is off as far as the agent is concerned.
  const enabledSkills =
    skills?.filter((skill) => skill.enabled && skill.compatible && !skill.error)
      .length ?? 0

  const renderServerSwitch = (entry: ConnectorEntry) => {
    const label = entry.connector?.name ?? entry.key
    const block = blockOf(entry)
    if (block) {
      // Off and locked here; the span carries the reason, since a disabled
      // switch gets no pointer events.
      return (
        <span
          className="inline-flex"
          title={t(
            block === 'network'
              ? 'common:secureEnvironmentBlock.webSearchOffline'
              : 'common:secureEnvironmentBlock.notAllowed'
          )}
          data-testid={`connector-blocked-${entry.key}`}
          onClick={(e) => e.stopPropagation()}
        >
          <Switch checked={false} disabled aria-label={label} />
        </span>
      )
    }
    // A tools-only server has no stored config to flip, so it stays read-only.
    if (!entry.config) {
      return <Switch checked disabled aria-label={label} />
    }
    return (
      <Switch
        aria-label={label}
        checked={entry.active}
        disabled={isServerPending(entry.key)}
        onCheckedChange={(checked) => {
          void toggleServer(entry.key, entry.config as MCPServerConfig, checked)
        }}
        onClick={(e) => {
          e.stopPropagation()
        }}
      />
    )
  }

  const renderSkillSwitch = (skill: AgentSkill) => {
    // A skill that failed to parse, or that this platform can't run, has
    // nothing to switch on — the skills page is where the reason lives.
    const blocked = Boolean(skill.error) || !skill.compatible
    return (
      <Switch
        aria-label={skill.name}
        checked={skill.enabled && !blocked}
        disabled={blocked || !onToggleSkill}
        onCheckedChange={(checked) => onToggleSkill?.(skill.name, checked)}
        onClick={(e) => {
          e.stopPropagation()
        }}
      />
    )
  }

  const renderTrigger = () => children(isOpen, sentConnectors, activeConnectors)

  /**
   * The line under a connector's name. A catalog connector says what it does
   * ("Web search"), on or off; a server the catalog does not know reads
   * "N tools · ≈X tokens" as before. The count line moves to the tooltip when
   * a tagline takes its place — the amber tools button already marks a
   * half-off connector, so "k of N tools" only has to be a hover away.
   */
  const renderCost = (entry: ConnectorEntry, muted: boolean) => {
    const tagline = entry.connector?.taglineKey
      ? t(entry.connector.taglineKey)
      : undefined
    const measured = entry.active && entry.tools.length > 0
    if (!tagline && !measured) return null
    const cost = measured ? costByServer.get(entry.key) : undefined
    const share =
      cost?.ctxShare !== undefined ? Math.round(cost.ctxShare * 100) : undefined
    const total = entry.tools.length
    const enabled = entry.tools.filter(
      (tool) => !disabledTools.has(createToolKey(entry.key, tool.name))
    ).length
    const partial = enabled < total
    const countLabel = !measured
      ? undefined
      : cost
        ? share !== undefined
          ? t(
              partial
                ? 'common:connectorsMenu.costSharePartial'
                : 'common:connectorsMenu.costShare',
              {
                enabled,
                count: partial ? total : cost.toolCount,
                tokens: formatTokenCount(cost.tokens),
                share,
              }
            )
          : t(
              partial
                ? 'common:connectorsMenu.costPartial'
                : 'common:connectorsMenu.cost',
              {
                enabled,
                count: partial ? total : cost.toolCount,
                tokens: formatTokenCount(cost.tokens),
              }
            )
        : partial
          ? t('common:connectorsMenu.toolCountPartial', {
              enabled,
              count: total,
            })
          : t('common:connectorsMenu.toolCount', { count: total })
    const heavy = Boolean(cost?.heavy) && !muted
    const heavyLabel =
      heavy && share !== undefined && toolCost?.ctxLen
        ? t('common:connectorsMenu.heavy', {
            share,
            ctx: formatTokenCount(toolCost.ctxLen),
          })
        : undefined
    // "Off for this chat" is state and outranks both; it only applies while
    // there is something on the wire to switch off.
    const label =
      muted && measured
        ? t('common:connectorsMenu.mutedForChat')
        : (tagline ?? countLabel)
    const title = [tagline ? countLabel : undefined, heavyLabel]
      .filter(Boolean)
      .join('\n')
    return (
      <span
        className={cn(
          'mt-0.5 block truncate text-xs text-muted-foreground',
          heavy && 'text-amber-600 dark:text-amber-400',
          muted && measured && 'line-through opacity-70'
        )}
        title={title || undefined}
        data-testid={`connector-cost-${entry.key}`}
        data-heavy={heavy ? 'true' : undefined}
      >
        {label}
      </span>
    )
  }

  /**
   * Opens the connector's tools for this chat: single tools on/off, and the
   * per-chat switch for the whole connector. Amber while some of it is off,
   * so the row says at a glance that the dialog holds a change.
   */
  const renderToolsButton = (entry: ConnectorEntry, muted: boolean) => {
    if (!entry.active) return null
    const label = t('common:connectorsMenu.configureTools')
    const partial = entry.tools.some((tool) =>
      disabledTools.has(createToolKey(entry.key, tool.name))
    )
    return (
      <button
        type="button"
        className={cn(
          'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground',
          (muted || partial) && 'text-amber-600 dark:text-amber-400'
        )}
        aria-label={label}
        title={label}
        data-testid={`connector-tools-${entry.key}`}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          openingToolsDialog.current = true
          handleOpenChange(false)
          setToolsDialogKey(entry.key)
        }}
      >
        <IconSettings size={14} />
      </button>
    )
  }

  const toolsDialogEntry = entries.find((entry) => entry.key === toolsDialogKey)

  return (
    <>
      <DropDrawer open={isOpen} onOpenChange={handleOpenChange}>
        <DropDrawerTrigger asChild>{renderTrigger()}</DropDrawerTrigger>
        <DropDrawerContent
          side="top"
          align="start"
          className={cn(
            'w-72 min-w-72',
            isMobile ? 'overflow-hidden!' : 'composer-menu composer-plugins-menu p-2'
          )}
          {...(!isMobile && { arrowPadding: 14, collisionPadding: 8 })}
          onClick={(e) => e.stopPropagation()}
          // Closing to open the tools dialog must not hand focus back to the
          // trigger: its tooltip opens on focus and would sit over the dialog.
          onCloseAutoFocus={(e: Event) => {
            if (openingToolsDialog.current) e.preventDefault()
            openingToolsDialog.current = false
          }}
        >
          {!isMobile && (
            <DropdownArrow asChild width={28} height={11}>
              <ComposerMenuPointer />
            </DropdownArrow>
          )}
          {(isMobile || agent) && (
            <>
              <DropDrawerLabel className="px-2 py-1">
                {t('common:pluginsMenu.title')}
              </DropDrawerLabel>
              <DropDrawerSeparator />
            </>
          )}
          {/* Vertical only: WebKit lets a scrollable list be dragged sideways
            on a horizontal swipe even with nothing to scroll to. */}
          <div className="max-h-72 overflow-y-auto overflow-x-hidden overscroll-x-none [scrollbar-gutter:stable]">
            {agent && (
              <>
                <Collapsible open={packagesOpen} onOpenChange={setPackagesOpen}>
                  <SectionHeader
                    label={t('common:pluginsMenu.packages')}
                    count={
                      installed.filter(
                        (p) =>
                          ids.includes(p.id) &&
                          usablePackage(p, Boolean(secure || planning))
                      ).length
                    }
                    open={packagesOpen}
                    onToggle={() => setPackagesOpen((open) => !open)}
                  />
                  <CollapsibleContent
                    className={cn(collapsiblePanelAnimation, 'pl-3')}
                  >
                    {packageScope &&
                      installed.map((p) => {
                        const limited = Boolean(secure || planning)
                        const available = usablePackage(p, limited)
                        return (
                          <DropDrawerItem
                            key={p.id}
                            onSelect={(e) => e.preventDefault()}
                            onClick={(e) => e.preventDefault()}
                            icon={
                              <Switch
                                aria-label={p.name}
                                checked={available && ids.includes(p.id)}
                                disabled={!available}
                                onCheckedChange={(enabled) => {
                                  usePackageSelection
                                    .getState()
                                    .setPackage(packageScope, p.id, enabled)
                                  toast.info(t('common:piPackages.nextTurn'))
                                }}
                              />
                            }
                          >
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate">{p.name}</span>
                              {limited && p.extensions && (
                                <small className="text-muted-foreground">
                                  {t('common:piPackages.restricted')}
                                </small>
                              )}
                            </span>
                          </DropDrawerItem>
                        )
                      })}
                    <DropDrawerItem
                      className="py-2"
                      onSelect={() => {
                        rememberCatalogOrigin()
                        void navigate({
                          to: route.piPackages,
                          search: {
                            scope: packageScope,
                            restricted:
                              Boolean(secure || planning) || undefined,
                          },
                        })
                      }}
                    >
                      <IconSearch
                        size={16}
                        aria-hidden="true"
                        className="text-muted-foreground"
                      />
                      <span className="text-sm">
                        {t('common:pluginsMenu.browsePackages')}
                      </span>
                    </DropDrawerItem>
                  </CollapsibleContent>
                </Collapsible>
                <DropDrawerSeparator />
              </>
            )}
            <Collapsible open={connectorsOpen} onOpenChange={setConnectorsOpen}>
              <SectionHeader
                label={t('common:connectors')}
                open={connectorsOpen}
                count={activeConnectors}
                onToggle={() => setConnectorsOpen((open) => !open)}
              />
              <CollapsibleContent
                className={cn(collapsiblePanelAnimation, 'pl-3')}
              >
                <DropDrawerGroup>
                  {entries.length === 0 && (
                    <DropDrawerItem disabled>
                      {t('common:connectorsMenu.empty')}
                    </DropDrawerItem>
                  )}
                  {entries.map((entry) => {
                    const status = effectiveMcpStatus(
                      entry.key,
                      statusByName.get(entry.key),
                      tools
                    )
                    const isError = entry.active && status?.status === 'error'
                    const name = entry.connector?.name ?? entry.key
                    const muted = mutedServers.includes(entry.key)
                    return (
                      <DropDrawerItem
                        key={entry.key}
                        className="py-2"
                        onSelect={(e) => e.preventDefault()}
                        onClick={(e) => e.preventDefault()}
                        icon={
                          <div
                            className="flex w-16 shrink-0 items-center justify-end gap-1"
                            data-testid={`connector-actions-${entry.key}`}
                          >
                            {renderToolsButton(entry, muted)}
                            {renderServerSwitch(entry)}
                          </div>
                        }
                      >
                        {/* The model rows' anatomy (`RouteRow`): a 32 px brand
                          mark, then title over tagline, both cut to one line
                          and centred on the mark. `min-h-9` keeps a row with
                          no second line as tall as its neighbours; the action
                          slot above is a fixed width so the switches line up. */}
                        <div className="flex min-h-9 min-w-0 flex-1 items-center gap-3 pr-2">
                          <span
                            aria-hidden="true"
                            className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary"
                            data-testid={`connector-mark-${entry.key}`}
                          >
                            {/* A catalog brand tile fills the square; a
                              hand-added server shows its initial on it. */}
                            <ServerIcon
                              connector={entry.connector}
                              name={name}
                              className="size-full bg-transparent"
                            />
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  'block min-w-0 truncate text-sm font-medium leading-tight',
                                  muted && 'text-muted-foreground'
                                )}
                                title={isError ? status?.error : undefined}
                                data-testid={`connector-name-${entry.key}`}
                              >
                                {name}
                              </span>
                              {isError && (
                                <span className="size-1.5 shrink-0 rounded-full bg-red-500" />
                              )}
                            </span>
                            {renderCost(entry, muted)}
                          </div>
                        </div>
                      </DropDrawerItem>
                    )
                  })}
                </DropDrawerGroup>
                <DropDrawerItem className="py-2" onSelect={goToConnectors}>
                  <div className="flex items-center gap-2">
                    <IconSettings size={16} className="text-muted-foreground" />
                    <span className="text-sm">
                      {t('common:connectorsMenu.manage')}
                    </span>
                  </div>
                </DropDrawerItem>
              </CollapsibleContent>
            </Collapsible>
            {/* No skills section where skills don't exist at all — the web
              build has no `invoke` to list them with. */}
            {skills && (
              <>
                <DropDrawerSeparator />
                <Collapsible open={skillsOpen} onOpenChange={setSkillsOpen}>
                  <SectionHeader
                    label={t('common:skills')}
                    open={skillsOpen}
                    count={enabledSkills}
                    onToggle={() => setSkillsOpen((open) => !open)}
                  />
                  <CollapsibleContent
                    className={cn(collapsiblePanelAnimation, 'pl-3')}
                  >
                    <DropDrawerGroup>
                      {skillsLoading && skills.length === 0 && (
                        <DropDrawerItem disabled>
                          <div className="flex items-center gap-2">
                            <IconLoader2
                              size={16}
                              className="animate-spin text-muted-foreground"
                            />
                            <span className="text-sm">
                              {t('common:agentSkill.loading')}
                            </span>
                          </div>
                        </DropDrawerItem>
                      )}
                      {!skillsLoading && skills.length === 0 && (
                        <DropDrawerItem disabled>
                          {t('common:pluginsMenu.emptySkills')}
                        </DropDrawerItem>
                      )}
                      {skills.map((skill) => (
                        <DropDrawerItem
                          key={skill.name}
                          className="py-2"
                          onSelect={(e) => e.preventDefault()}
                          onClick={(e) => e.preventDefault()}
                          icon={renderSkillSwitch(skill)}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="truncate text-sm"
                              title={skill.error ?? skill.description}
                            >
                              {skill.name}
                            </span>
                            {skill.error && (
                              <span className="size-1.5 shrink-0 rounded-full bg-red-500" />
                            )}
                          </div>
                        </DropDrawerItem>
                      ))}
                    </DropDrawerGroup>
                    <DropDrawerItem className="py-2" onSelect={goToSkills}>
                      <div className="flex items-center gap-2">
                        <IconSettings
                          size={16}
                          className="text-muted-foreground"
                        />
                        <span className="text-sm">
                          {t('common:pluginsMenu.manageSkills')}
                        </span>
                      </div>
                    </DropDrawerItem>
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </div>
        </DropDrawerContent>
      </DropDrawer>
      <ConnectorToolsDialog
        open={toolsDialogKey !== null}
        onOpenChange={(open) => {
          if (!open) setToolsDialogKey(null)
        }}
        serverKey={toolsDialogKey ?? ''}
        connector={toolsDialogEntry?.connector}
        scope={toolsScope}
      />
    </>
  )
})
