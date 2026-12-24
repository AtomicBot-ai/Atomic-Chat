import React, { memo, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { IconLoader2, IconSettings } from '@/components/icons/tabler'
import { toast } from 'sonner'
import { ChevronRight } from '@/components/icons/lucide'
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
import { matchesSkill, skillTitle } from './agentSkillSlash'
import { Input } from '@/components/ui/input'
import type { ToolsLocation } from './ToolsHub'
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
  // Counts include only usable entries in the current scope.
  children: (isOpen: boolean, count: number) => React.ReactNode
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
  onManage?: (location: ToolsLocation) => void
  onSkills?: () => void
  onUse?: (skill: AgentSkill) => void
  onToggleSkill?: (name: string, enabled: boolean) => void
  appSkills?: AgentSkill[]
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
          <span className="text-xs text-muted-foreground inline-flex min-w-5 items-center justify-center tabular-nums">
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

// Agent switches affect one task. The manager owns installation and global
// configuration, while the gear opens individual tools in the current scope.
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
  appSkills,
  onManage,
  onSkills,
  onUse,
}: DropdownPluginsProps) {
  const isMobile = useIsMobile()
  const [isOpen, setIsOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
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
  const ids = usePackageSelection((s) =>
    selectedPackageIds(s, packageScope ?? '')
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
  const task = agent ? packageScope : undefined
  const scopeId = task || (!initialMessage && currentThread?.id) || ''
  // Connectors switched off for this chat only.
  const mutedServers = useToolAvailable(
    (state) => state.mutedServers[scopeId] ?? state.defaultMutedServers
  )
  // Single tools switched off in this scope (see `ConnectorToolsDialog`).
  const disabledToolKeys = useToolAvailable(
    (state) => state.disabledTools[scopeId] ?? state.defaultDisabledTools
  )
  const disabledTools = useMemo(
    () => new Set(disabledToolKeys),
    [disabledToolKeys]
  )
  const toolsScope: ConnectorToolsScope = scopeId
    ? { kind: 'thread', threadId: scopeId }
    : { kind: 'default' }

  const handleOpenChange = (open: boolean) => {
    if (open) {
      setQuery('')
      if (onManage) requestAnimationFrame(() => searchInput.current?.focus())
    }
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

  const availableConnector = (entry: ConnectorEntry) =>
    entry.active &&
    !blockOf(entry) &&
    !mutedServers.includes(entry.key) &&
    !(agent && planning) &&
    !isServerPending(entry.key) &&
    effectiveMcpStatus(entry.key, statusByName.get(entry.key), tools)
      ?.status !== 'error' &&
    entry.tools.some(
      (tool) => !disabledTools.has(createToolKey(entry.key, tool.name))
    )
  const sentConnectors = entries.filter(availableConnector).length
  const enabledSkills =
    skills?.filter((skill) => skill.enabled && skill.compatible && !skill.error)
      .length ?? 0
  const enabledPackages = agent
    ? installed.filter(
        (p) =>
          ids.includes(p.id) && usablePackage(p, Boolean(secure || planning))
      ).length
    : 0
  const count = sentConnectors + enabledSkills + enabledPackages
  const matches = (...parts: (string | undefined)[]) =>
    parts.join(' ').toLowerCase().includes(needle)
  const servers = entries.filter(({ key, connector }) =>
    matches(
      key,
      connector?.name,
      connector?.taglineKey && t(connector.taglineKey)
    )
  )
  const suggestions = needle
    ? MCP_CONNECTORS.filter(
        (c) =>
          !c.hidden &&
          !findInstalledServer(c, mcpServers) &&
          matches(c.name, c.taglineKey && t(c.taglineKey))
      )
    : []
  const visibleSkills = skills?.filter((s) => matchesSkill(s, needle)) ?? []
  const packages = agent
    ? installed.filter((p) =>
        matches(p.name, p.description, ...p.skills, ...p.prompts)
      )
    : []
  const openManager = (
    page: ToolsLocation['page'],
    search = query.trim(),
    installedId?: string
  ) => {
    openingToolsDialog.current = true
    handleOpenChange(false)
    if (onManage)
      return onManage({
        page,
        query: search,
        ...(installedId && { installedId }),
      })
    if (page === 'packages') {
      rememberCatalogOrigin()
      void navigate({
        to: route.piPackages,
        search: {
          scope: packageScope,
          restricted: Boolean(secure || planning) || undefined,
        },
      })
    } else
      void navigate({
        to: page === 'skills' ? route.skills.index : route.connectors.index,
      })
  }

  const renderServerSwitch = (entry: ConnectorEntry) => {
    const label = entry.connector?.name ?? entry.key
    const block = blockOf(entry)
    if (task && planning)
      return <Switch checked={false} disabled aria-label={label} />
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
    if (task && !isServerPending(entry.key)) {
      const failed =
        effectiveMcpStatus(entry.key, statusByName.get(entry.key), tools)
          ?.status === 'error'
      if (!entry.active || failed)
        return (
          <button
            type="button"
            className="truncate text-xs text-primary hover:underline"
            onClick={(e) => {
              e.stopPropagation()
              openManager('connectors', label)
            }}
          >
            {t(
              failed ? 'common:taskTools.reconnect' : 'common:taskTools.connect'
            )}
          </button>
        )
      return (
        <Switch
          aria-label={label}
          checked={availableConnector(entry)}
          disabled={!entry.tools.length}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={(on) => {
            const access = useToolAvailable.getState()
            access.setServerMutedForThread(task, entry.key, !on)
            const keys = entry.tools.map((tool) =>
              createToolKey(entry.key, tool.name)
            )
            if (on && keys.every((key) => disabledTools.has(key)))
              access.setToolsDisabledForThread(task, keys, false)
          }}
        />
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
    const blocked =
      Boolean(skill.error) ||
      !skill.compatible ||
      Boolean(
        task &&
          (skill.unavailableReasons.length ||
            (planning && skill.reserved && skill.name === 'schedule-task'))
      )
    return (
      <Switch
        aria-label={skill.name}
        checked={skill.enabled && !blocked}
        disabled={blocked || !onToggleSkill}
        onCheckedChange={(checked) => {
          if (
            task &&
            checked &&
            appSkills?.some((item) => item.name === skill.name && !item.enabled)
          ) {
            openManager('skills', skill.name)
          } else onToggleSkill?.(skill.name, checked)
        }}
        onClick={(e) => {
          e.stopPropagation()
        }}
      />
    )
  }

  const renderTrigger = () => children(isOpen, count)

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
    if (
      !entry.active ||
      (task &&
        (planning ||
          blockOf(entry) ||
          effectiveMcpStatus(entry.key, statusByName.get(entry.key), tools)
            ?.status === 'error'))
    )
      return null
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
          callout={!isMobile}
          side="top"
          align="start"
          className={cn(
            'w-72 min-w-72 max-h-[var(--radix-dropdown-menu-content-available-height)]',
            skills && 'w-80',
            isMobile
              ? 'overflow-hidden!'
              : 'composer-menu composer-plugins-menu p-2'
          )}
          {...(!isMobile && { arrowPadding: 16, collisionPadding: 8 })}
          onClick={(e) => e.stopPropagation()}
          // Closing to open the tools dialog must not hand focus back to the
          // trigger: its tooltip opens on focus and would sit over the dialog.
          onCloseAutoFocus={(e: Event) => {
            if (openingToolsDialog.current) e.preventDefault()
            openingToolsDialog.current = false
          }}
        >
          {isMobile && <DropDrawerLabel>{t('common:tools')}</DropDrawerLabel>}
          {skills && (
            <Input
              ref={searchInput}
              type="search"
              aria-label={t('common:taskTools.search')}
              placeholder={t('common:taskTools.search')}
              value={query}
              className="mb-1 shrink-0 rounded-xl border-0 bg-muted shadow-none"
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  event.currentTarget
                    .closest('[role=menu]')
                    ?.querySelector<HTMLElement>(
                      '[role=menuitem]:not([data-disabled])'
                    )
                    ?.focus()
                }
                if (event.key !== 'Escape') event.stopPropagation()
              }}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          <div className="min-h-0 max-h-72 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-gutter:stable]">
            {skills && !count && !needle && (
              <p className="p-2 text-xs text-muted-foreground">
                {t('common:taskTools.hint')}
              </p>
            )}
            {needle &&
              !servers.length &&
              !suggestions.length &&
              !packages.length &&
              !visibleSkills.length && (
                <p className="p-2 text-sm text-muted-foreground">
                  {t('common:taskTools.empty')}
                </p>
              )}
            {onSkills && skills && (
              <>
                <DropDrawerItem
                  onSelect={() => {
                    openingToolsDialog.current = true
                    handleOpenChange(false)
                    onSkills()
                  }}
                  icon={
                    agent ? (
                      <span className="text-xs text-muted-foreground">
                        {t('common:taskTools.scope')}
                      </span>
                    ) : undefined
                  }
                >
                  <span className="flex items-center gap-1 font-medium">
                    {t('common:skills')} <ChevronRight className="size-4" />
                  </span>
                </DropDrawerItem>
                {visibleSkills.slice(0, needle ? undefined : 4).map((skill) => (
                  <DropDrawerItem
                    key={skill.name}
                    icon={renderSkillSwitch(skill)}
                    onSelect={() => {
                      if (!skill.enabled || skill.error || !skill.compatible)
                        return openManager('skills', skill.name)
                      openingToolsDialog.current = true
                      handleOpenChange(false)
                      onUse?.(skill)
                    }}
                  >
                    <span
                      className="flex min-w-0 items-baseline gap-1.5 pe-2"
                      title={skill.error || skill.description}
                    >
                      <span className="truncate">{skillTitle(skill.name)}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        /{skill.name}
                      </span>
                    </span>
                  </DropDrawerItem>
                ))}
                <DropDrawerSeparator />
              </>
            )}
            {agent && (!onManage || packages.length > 0) && (
              <>
                <Collapsible
                  open={!!needle || packagesOpen}
                  onOpenChange={setPackagesOpen}
                >
                  <SectionHeader
                    label={t('common:pluginsMenu.packages')}
                    count={enabledPackages}
                    open={!!needle || packagesOpen}
                    onToggle={() => setPackagesOpen((open) => !open)}
                  />
                  <CollapsibleContent
                    className={cn(collapsiblePanelAnimation, 'pl-3')}
                  >
                    {packageScope &&
                      packages.map((p) => {
                        const limited = Boolean(secure || planning)
                        const available = usablePackage(p, limited)
                        return (
                          <DropDrawerItem
                            key={p.id}
                            onSelect={(e) =>
                              onManage
                                ? openManager('packages', p.name, p.id)
                                : e.preventDefault()
                            }
                            icon={
                              <Switch
                                aria-label={p.name}
                                onClick={(event) => event.stopPropagation()}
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
                    {!onManage && (
                      <DropDrawerItem onSelect={() => openManager('packages')}>
                        <span className="truncate">
                          {t('common:pluginsMenu.browsePackages')}
                        </span>
                      </DropDrawerItem>
                    )}
                  </CollapsibleContent>
                </Collapsible>
                <DropDrawerSeparator />
              </>
            )}
            <Collapsible
              open={!!needle || connectorsOpen}
              onOpenChange={setConnectorsOpen}
            >
              <SectionHeader
                label={t('common:connectors') + (onManage ? ' · MCP' : '')}
                open={!!needle || connectorsOpen}
                count={sentConnectors}
                onToggle={() => setConnectorsOpen((open) => !open)}
              />
              <CollapsibleContent
                className={cn(collapsiblePanelAnimation, 'pl-3')}
              >
                <DropDrawerGroup>
                  {!needle && entries.length === 0 && (
                    <DropDrawerItem disabled>
                      {t('common:connectorsMenu.empty')}
                    </DropDrawerItem>
                  )}
                  {suggestions.map((c) => (
                    <DropDrawerItem
                      key={c.serverKey}
                      onSelect={() => openManager('connectors', c.name)}
                      icon={
                        <span className="text-xs text-primary">
                          {t('common:taskTools.connect')}
                        </span>
                      }
                    >
                      {c.name}
                    </DropDrawerItem>
                  ))}
                  {servers.map((entry) => {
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
                <DropDrawerItem
                  className="py-2"
                  onSelect={() => openManager('connectors')}
                >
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
            {skills && !onSkills && (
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
                    <DropDrawerItem
                      className="py-2"
                      onSelect={() => openManager('skills')}
                    >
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
          {onManage && (
            <>
              <DropDrawerSeparator />
              {agent && (
                <DropDrawerItem
                  className="shrink-0"
                  onSelect={() => openManager('packages')}
                  icon={<ChevronRight className="size-4" />}
                >
                  <span className="truncate">
                    {needle
                      ? t('common:taskTools.searchPackages', {
                          query: query.trim(),
                        })
                      : t('common:pluginsMenu.browsePackages')}
                  </span>
                </DropDrawerItem>
              )}
              <DropDrawerItem
                className="shrink-0"
                onSelect={() => openManager('skills')}
              >
                <IconSettings size={16} /> {t('common:taskTools.manage')}
              </DropDrawerItem>
            </>
          )}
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
