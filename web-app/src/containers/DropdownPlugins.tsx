import React, { memo, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { IconLoader2, IconSettings } from '@/components/icons/tabler'
import { toast } from 'sonner'
import {
  Book,
  ChevronLeft,
  ChevronRight,
  Package,
  Plug,
  Search,
} from '@/components/icons/lucide'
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
import type { ToolsLocation, ToolsPage } from './ToolsHub'
import { Switch } from '@/components/ui/switch'

import EnableTaskConnectorDialog from './dialogs/EnableTaskConnectorDialog'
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
  children: (
    isOpen: boolean,
    count: number,
    summary?: string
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
  onManage?: (location: ToolsLocation) => void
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

function setTaskConnector(
  task: string,
  key: string,
  tools: MCPTool[],
  on: boolean
) {
  const access = useToolAvailable.getState()
  access.setServerMutedForThread(task, key, !on)
  if (!on) return
  const keys = tools.map((tool) => createToolKey(key, tool.name))
  const disabled = access.getDisabledToolsForThread(task)
  if (keys.length && keys.every((name) => disabled.includes(name))) {
    access.setToolsDisabledForThread(task, keys, false)
  }
}

// The web build has no skill registry or embedded manager. Keep its inline
// sections and route-based configuration.
function InlineSection({
  label,
  count,
  defaultOpen = false,
  children,
}: {
  label: string
  count: number
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <DropDrawerItem
        aria-expanded={open}
        onClick={(event) => {
          event.preventDefault()
          setOpen(!open)
        }}
        icon={
          count > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {count}
            </span>
          )
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <ChevronRight
            className={cn('size-4 transition-transform', open && 'rotate-90')}
          />
          <span className="truncate font-medium">{label}</span>
        </span>
      </DropDrawerItem>
      <CollapsibleContent className={cn(collapsiblePanelAnimation, 'pl-3')}>
        {children}
      </CollapsibleContent>
    </Collapsible>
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
  onUse,
}: DropdownPluginsProps) {
  const isMobile = useIsMobile()
  const [isOpen, setIsOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const [section, setSection] = useState<ToolsPage>()
  const showSection = (next?: ToolsPage) => {
    setSection(next)
    setQuery('')
  }
  React.useEffect(() => {
    if (!isOpen) return
    // Wait for the resized menu to move above the trigger. Radix hands focus
    // to the menu on pointer leave while the old row moves out from under it.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => searchInput.current?.focus())
    })
    return () => cancelAnimationFrame(frame)
  }, [isOpen, section])
  // Connector whose tools dialog is open. The menu closes first: a dialog
  // over a modal menu fights it for focus and pointer events.
  const [toolsDialogKey, setToolsDialogKey] = useState<string | null>(null)
  const [enableKey, setEnableKey] = useState<string>()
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
    if (open) showSection()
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
  const skillExample = (skill: AgentSkill) =>
    skill.reserved
      ? t('common:taskTools.examples.' + skill.name, {
          defaultValue: skill.description,
        })
      : skill.description
  const skillQuery = needle.replace(/^\//, '')
  const visibleSkills =
    skills?.filter(
      (skill) => matchesSkill(skill, skillQuery) || matches(skillExample(skill))
    ) ?? []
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

  const renderServerSwitch = (entry: ConnectorEntry, failed: boolean) => {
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
    if (task) {
      const needsStart = !entry.active || failed
      return (
        <Switch
          aria-label={label}
          checked={availableConnector(entry)}
          disabled={
            isServerPending(entry.key) ||
            (needsStart ? !entry.config : !entry.tools.length)
          }
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={(on) => {
            if (on && needsStart) {
              // Starting a stopped server affects other tasks. Confirm that
              // separately from muting a running connector for this task.
              openingToolsDialog.current = true
              handleOpenChange(false)
              setEnableKey(entry.key)
              return
            }
            setTaskConnector(task, entry.key, entry.tools, on)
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

  const enableEntry = entries.find((entry) => entry.key === enableKey)
  const toolsDialogEntry = entries.find((entry) => entry.key === toolsDialogKey)

  const sections = {
    skills: {
      label: t('common:skills'),
      hint: t('common:taskTools.skillsHint'),
      search: t('common:taskTools.findSkills'),
      icon: Book,
      count: enabledSkills,
      matches: visibleSkills.length,
      action: t('common:pluginsMenu.manageSkills'),
      rows: () => (
        <>
          {!needle && !visibleSkills.length && (
            <DropDrawerItem disabled>
              {skillsLoading && (
                <IconLoader2 size={16} className="animate-spin" />
              )}
              {t(
                skillsLoading
                  ? 'common:agentSkill.loading'
                  : 'common:pluginsMenu.emptySkills'
              )}
            </DropDrawerItem>
          )}
          {visibleSkills.map((skill) => (
            <DropDrawerItem
              key={skill.name}
              icon={renderSkillSwitch(skill)}
              onSelect={(event) => {
                if (!onUse) return event.preventDefault()
                if (!skill.enabled || skill.error || !skill.compatible)
                  return openManager('skills', skill.name)
                openingToolsDialog.current = true
                handleOpenChange(false)
                onUse(skill)
              }}
            >
              <span
                className="flex min-w-0 flex-col gap-0.5 py-0.5 pe-2"
                title={skill.error || skill.description}
              >
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-medium">
                    {skillTitle(skill.name)}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    /{skill.name}
                  </span>
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {skill.error || skillExample(skill)}
                </span>
              </span>
            </DropDrawerItem>
          ))}
        </>
      ),
    },
    connectors: {
      label: t('common:connectors'),
      hint: t('common:taskTools.connectorsHint'),
      search: t('common:taskTools.findConnectors'),
      icon: Plug,
      count: sentConnectors,
      matches: servers.length + suggestions.length,
      action: t('common:connectorsMenu.manage'),
      rows: () => (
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
                <Switch
                  aria-label={c.name}
                  checked={false}
                  onClick={(event) => event.stopPropagation()}
                  onCheckedChange={() => openManager('connectors', c.name)}
                />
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
                    {renderServerSwitch(entry, isError)}
                  </div>
                }
              >
                {/* Keep single-line entries as tall as connectors with a tagline. */}
                <div className="flex min-h-9 min-w-0 flex-1 items-center gap-3 pr-2">
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary"
                    data-testid={`connector-mark-${entry.key}`}
                  >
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
      ),
    },
    packages: {
      label: t('common:pluginsMenu.packages'),
      hint: t('common:taskTools.packagesHint'),
      search: t('common:piPackages.search'),
      icon: Package,
      count: enabledPackages,
      matches: packages.length,
      action: needle
        ? t('common:taskTools.searchPackages', { query: query.trim() })
        : t('common:pluginsMenu.browsePackages'),
      rows: () => (
        <>
          {!needle && !packages.length && (
            <DropDrawerItem disabled>
              {t('common:piPackages.empty')}
            </DropDrawerItem>
          )}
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
                  <span className="flex min-w-0 flex-col gap-0.5 pe-2">
                    <span className="truncate font-medium">{p.name}</span>
                    {limited && p.extensions ? (
                      <small className="line-clamp-2 text-xs text-muted-foreground">
                        {t('common:piPackages.restricted')}
                      </small>
                    ) : (
                      <span
                        className="truncate text-xs text-muted-foreground"
                        title={p.description}
                      >
                        {p.description || p.version}
                      </span>
                    )}
                  </span>
                </DropDrawerItem>
              )
            })}
        </>
      ),
    },
  }
  const pages: ToolsPage[] = agent
    ? ['skills', 'connectors', 'packages']
    : ['skills', 'connectors']
  const summary = skills
    ? pages
        .map((page) => `${sections[page].label} ${sections[page].count}`)
        .join(' · ')
    : undefined
  const results = (section ? [section] : pages).filter(
    (page) => !needle || sections[page].matches
  )
  const searchLabel = section
    ? sections[section].search
    : t('common:taskTools.search')
  const manage = (page: ToolsPage) => (
    <DropDrawerItem className="shrink-0" onSelect={() => openManager(page)}>
      {page === 'packages' ? (
        <Package className="size-4" />
      ) : (
        <IconSettings size={16} />
      )}
      <span className="truncate">{sections[page].action}</span>
    </DropDrawerItem>
  )

  return (
    <>
      <DropDrawer open={isOpen} onOpenChange={handleOpenChange}>
        <DropDrawerTrigger asChild>
          {children(isOpen, count, summary)}
        </DropDrawerTrigger>
        <DropDrawerContent
          callout={!isMobile}
          side="top"
          align="start"
          className={cn(
            'w-72 min-w-72 max-h-[var(--radix-dropdown-menu-content-available-height)]',
            skills && 'w-[22rem] max-w-[calc(100vw-16px)]',
            isMobile
              ? 'overflow-hidden!'
              : 'composer-menu composer-plugins-menu p-2'
          )}
          {...(!isMobile && { arrowPadding: 16, collisionPadding: 8 })}
          onClick={(e) => e.stopPropagation()}
          onEscapeKeyDown={(event: KeyboardEvent) => {
            if (section) {
              event.preventDefault()
              showSection()
            }
          }}
          // Closing to open the tools dialog must not hand focus back to the
          // trigger: its tooltip opens on focus and would sit over the dialog.
          onCloseAutoFocus={(e: Event) => {
            if (openingToolsDialog.current) e.preventDefault()
            openingToolsDialog.current = false
          }}
        >
          {isMobile && <DropDrawerLabel>{t('common:tools')}</DropDrawerLabel>}
          {skills ? (
            <>
              {section && (
                <DropDrawerItem
                  className="shrink-0"
                  aria-label={t('common:back')}
                  onClick={(event) => {
                    event.preventDefault()
                    showSection()
                  }}
                >
                  <ChevronLeft className="size-4" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {sections[section].label}
                  </span>
                  {agent && (
                    <span className="truncate text-xs text-muted-foreground">
                      {t('common:taskTools.scope')}
                    </span>
                  )}
                </DropDrawerItem>
              )}
              <div className="relative mb-1 shrink-0">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchInput}
                  type="search"
                  aria-label={searchLabel}
                  placeholder={searchLabel}
                  value={query}
                  className="rounded-xl border-0 bg-muted ps-8 shadow-none focus-visible:ring-inset focus-visible:ring-1 focus-visible:ring-foreground/15"
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      event.currentTarget
                        .closest('[role=menu]')
                        ?.querySelector<HTMLElement>(
                          '[data-tools-list] [role=menuitem]:not([data-disabled]), [data-tools-action] [role=menuitem]'
                        )
                        ?.focus()
                    }
                    if (event.key !== 'Escape') event.stopPropagation()
                  }}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div
                key={section ?? 'all'}
                data-tools-list
                className="min-h-0 max-h-72 overflow-y-auto overflow-x-hidden overscroll-contain"
              >
                {!section && !needle
                  ? pages.map((page) => {
                      const { label, hint, icon: Icon, count } = sections[page]
                      return (
                        <DropDrawerItem
                          key={page}
                          onClick={(event) => {
                            event.preventDefault()
                            showSection(page)
                          }}
                        >
                          <Icon className="size-5 text-foreground" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
                            <span className="truncate font-medium">
                              {label}
                            </span>
                            <span
                              className="truncate text-xs text-muted-foreground"
                              title={hint}
                            >
                              {hint}
                            </span>
                          </span>
                          {count > 0 && (
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              {t('common:taskTools.enabledCount', { count })}
                            </span>
                          )}
                          <ChevronRight className="size-4" />
                        </DropDrawerItem>
                      )
                    })
                  : results.map((page) => (
                      <React.Fragment key={page}>
                        {!section && (
                          <div className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                            {sections[page].label}
                          </div>
                        )}
                        {sections[page].rows()}
                      </React.Fragment>
                    ))}
                {!results.length && (
                  <p className="p-2 text-sm text-muted-foreground">
                    {t('common:taskTools.empty')}
                  </p>
                )}
              </div>
              {(section || (needle && agent)) && (
                <div
                  data-tools-action
                  className="mt-1 shrink-0 border-t border-border/60 pt-1"
                >
                  {manage(section ?? 'packages')}
                </div>
              )}
            </>
          ) : (
            <div className="min-h-0 max-h-72 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-gutter:stable]">
              {agent && (
                <>
                  <InlineSection
                    label={sections.packages.label}
                    count={enabledPackages}
                  >
                    {sections.packages.rows()}
                    {manage('packages')}
                  </InlineSection>
                  <DropDrawerSeparator />
                </>
              )}
              <InlineSection
                label={sections.connectors.label}
                count={sentConnectors}
                defaultOpen
              >
                {sections.connectors.rows()}
                {manage('connectors')}
              </InlineSection>
            </div>
          )}
        </DropDrawerContent>
      </DropDrawer>
      {task && enableEntry?.config && !planning && !blockOf(enableEntry) && (
        <EnableTaskConnectorDialog
          key={enableEntry.key}
          serverKey={enableEntry.key}
          connector={enableEntry.connector}
          config={enableEntry.config}
          onEnabled={(tools) =>
            setTaskConnector(task, enableEntry.key, tools, true)
          }
          onClose={() => setEnableKey(undefined)}
        />
      )}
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
