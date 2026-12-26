import { settingsSearchFields } from './settings-search-fields'
import { route } from '@/constants/routes'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'
import { settingsAliases } from '@/locales/ru/common.json'
import {
  Settings,
  AppWindow,
  Keyboard,
  MessageCircleMore,
  Import,
  FileText,
  Mic,
  Image,
  Folder,
  Puzzle,
  Package,
  Book,
  Shield,
  Cpu,
  Activity,
  Globe,
  Info,
  RadioTower,
  CircleUserRound,
  Network,
  type LucideIcon,
} from '@/components/icons/lucide'

export type SettingsEntry = {
  path: string
  label: string
  Icon: LucideIcon
  group: 'app' | 'conversation' | 'models' | 'system'
  aliases: string
  /** Previous category names still rank above matches in unrelated descriptions. */
  formerLabel?: string
  /** Localized row names, not live values: never index tokens or private paths. */
  settings: string[]
  parent?: string
  feature?: PlatformFeature
}

const categories: SettingsEntry[] = [
  {
    path: '/settings/general',
    label: 'common:general',
    Icon: Settings,
    group: 'app',
    aliases: 'language startup notifications',
    settings: [
      'common:language',
      ...(IS_TAURI && !import.meta.env.DEV
        ? ['settings:general.launchAtStartup']
        : []),
      'settings:general.preloadModelOnStartup',
      'settings:chatBehavior.desktopNotifications',
    ],
  },
  {
    path: '/settings/interface',
    label: 'common:interface',
    Icon: AppWindow,
    group: 'app',
    aliases: 'appearance theme font size light dark system',
    settings: [
      'settings:interface.theme',
      'settings:interface.fontFamily',
      'settings:interface.fontSwiss',
      'settings:interface.fontSize',
      ...(IS_TAURI && (IS_MACOS || IS_WINDOWS || IS_LINUX) ? ['settings:interface.tabsOnClose','settings:interface.confirmQuit'] : []),
      'settings:interface.composerLayout',
      'settings:interface.reduceTransparency',
      'settings:interface.reduceMotion',
      'settings:interface.resetToDefault',
    ],
  },
  {
    path: '/settings/shortcuts',
    label: 'common:keyboardShortcuts',
    Icon: Keyboard,
    group: 'app',
    aliases: 'keyboard hotkeys',
    settings: [],
  },
  ...(PlatformFeatures[PlatformFeature.ACCOUNTS]
    ? [
        {
          path: route.account.index,
          label: 'common:navigation.account',
          Icon: CircleUserRound,
          group: 'app' as const,
          aliases: 'account profile sign in devices',
          settings: [],
        },
        {
          path: route.account.remote,
          label: 'common:navigation.remoteModels',
          Icon: Network,
          group: 'app' as const,
          parent: route.account.index,
          aliases: 'remote models sharing',
          settings: [],
        },
      ]
    : []),
  {
    path: '/settings/assistant',
    label: 'common:settingsWindow.chat',
    Icon: MessageCircleMore,
    group: 'conversation',
    aliases: 'assistant profile prompt instruction thinking reasoning spelling',
    settings: [
      'settings:others.spellCheck',
      'settings:general.thinkingEffort',
      'assistants:defaultAssistantSection',
    ],
  },
  {
    path: route.settings.chatHistory,
    feature: PlatformFeature.SYSTEM_INTEGRATIONS,
    label: 'common:settingsWindow.importChats',
    formerLabel: 'common:settingsWindow.chatHistory',
    Icon: Import,
    group: 'conversation',
    aliases: 'import chats chat history projects codex claude code pi github copilot cli',
    settings: ['settings:agentHistory.title'],
  },
  {
    path: '/settings/attachments',
    label: 'common:attachments',
    Icon: FileText,
    group: 'conversation',
    aliases: 'files documents upload rag retrieval chunk parse',
    settings: [
      'settings:attachments.enable',
      'settings:attachments.parseMode',
      'settings:attachments.autoInlineThreshold',
      'settings:attachments.maxFile',
      'settings:attachments.topK',
      'settings:attachments.threshold',
      'settings:attachments.chunkSize',
      'settings:attachments.chunkOverlap',
      'settings:attachments.searchMode',
      'settings:attachments.maxImageSize',
    ],
  },
  {
    path: '/settings/voice',
    feature: PlatformFeature.VOICE_INPUT,
    label: 'common:voice',
    Icon: Mic,
    group: 'conversation',
    aliases: 'microphone speech audio recording',
    settings: [],
  },
  {
    path: '/settings/media',
    feature: PlatformFeature.MEDIA_GENERATION,
    label: 'common:settingsWindow.media',
    Icon: Image,
    group: 'conversation',
    aliases: 'images video generation folder',
    settings: [],
  },
  {
    path: '/settings/storage',
    label: 'common:settingsWindow.storage',
    Icon: Folder,
    group: 'models',
    aliases: 'model files disk folder token huggingface logs memory',
    settings: [
      'settings:dataFolder.appData',
      'settings:dataFolder.appLogs',
      'settings:general.huggingfaceToken',
      ...(IS_TAURI
        ? [
            'settings:localModelLocations.scanTitle',
            'settings:localModelLocations.foldersTitle',
          ]
        : []),
    ],
  },
  {
    path: '/connectors',
    label: 'common:navigation.mcpConnectors',
    Icon: Puzzle,
    group: 'models',
    aliases: 'mcp tools plugins connection',
    settings: [
      'mcp-connectors:advancedSection',
      'mcp-servers:allowPermissions',
      'mcp-servers:runtimeSettings.toolCallTimeout',
    ],
  },
  ...(IS_TAURI && !IS_IOS && !IS_ANDROID
    ? [
        {
          path: route.piPackages,
          label: 'common:piPackages.title',
          Icon: Package,
          group: 'models' as const,
          aliases: 'pi packages extensions install',
          settings: [],
        },
      ]
    : []),
  {
    path: '/skills',
    label: 'common:skills',
    Icon: Book,
    group: 'models',
    aliases: 'skills instructions',
    settings: [],
  },
  {
    path: '/settings/privacy',
    label: 'common:settingsWindow.privacy',
    Icon: Shield,
    group: 'system',
    aliases: 'analytics permissions data privacy security approval',
    settings: [
      'settings:chatBehavior.autoApproveTools',
      'settings:privacy.analytics',
      'settings:privacy.helpUsImprove',
    ],
  },
  {
    path: '/settings/hardware',
    label: 'common:hardware',
    Icon: Cpu,
    group: 'system',
    aliases: 'cpu gpu ram memory device processor',
    settings: [
      'settings:hardware.totalRam',
      'settings:hardware.availableRam',
      'settings:hardware.cores',
    ],
  },
  {
    path: route.systemMonitor,
    feature: PlatformFeature.HARDWARE_MONITORING,
    label: 'system-monitor:title',
    Icon: Activity,
    group: 'system',
    aliases: 'cpu gpu ram memory usage performance',
    settings: [
      'system-monitor:cpuUsage',
      'system-monitor:memoryUsage',
      'system-monitor:usedRam',
      ...(!IS_MACOS ? ['system-monitor:activeGpus'] : []),
    ],
  },
  {
    path: '/settings/connections',
    label: 'common:settingsWindow.connections',
    Icon: Globe,
    group: 'system',
    aliases: 'network server api proxy port host remote lan',
    settings: [],
  },
  {
    path: '/settings/about',
    label: 'common:settingsWindow.about',
    Icon: Info,
    group: 'system',
    aliases: 'version update contact support reset',
    settings: [
      'settings:general.appVersion',
      'settings:general.coreVersion',
      'chat:pi.version',
      'settings:general.checkForUpdates',
      'settings:others.resetFactory',
      'settings:general.contactEmail',
    ],
  },
  {
    path: '/settings/local-api-server',
    feature: PlatformFeature.LOCAL_API_SERVER,
    label: 'common:local_api_server',
    Icon: RadioTower,
    group: 'system',
    parent: '/settings/connections',
    aliases: 'server port host configuration',
    settings: [],
  },
  {
    path: '/settings/remote-lan',
    feature: PlatformFeature.LOCAL_API_SERVER,
    label: 'common:remote_access',
    Icon: Globe,
    group: 'system',
    parent: '/settings/connections',
    aliases: 'remote network lan access',
    settings: [
      'settings:remoteLan.lan.title',
      'settings:remoteLan.lan.autoStartTitle',
      ...(PlatformFeatures[PlatformFeature.REMOTE_ACCESS]
        ? [
            'settings:remoteLan.remote.title',
            'settings:remoteLan.remote.autoStartTitle',
          ]
        : []),
    ],
  },
  {
    path: '/settings/https-proxy',
    feature: PlatformFeature.HTTPS_PROXY,
    label: 'common:https_proxy',
    Icon: Globe,
    group: 'system',
    parent: '/settings/connections',
    aliases: 'proxy network authentication username password connection',
    settings: [
      'settings:httpsProxy.proxyUrl',
      'settings:httpsProxy.authentication',
      'settings:httpsProxy.username',
      'settings:httpsProxy.password',
    ],
  },
]

// The menu and the search index must agree on which pages can run here.
export const settingsCatalog = categories.filter(({ path, feature }) => {
  if (path === route.settings.connections)
    return (
      PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] ||
      PlatformFeatures[PlatformFeature.HTTPS_PROXY]
    )
  return !feature || PlatformFeatures[feature]
})

export type SettingsSearchResult = {
  entry: SettingsEntry
  title: string
  row?: string
}
const normalize = (value: string) =>
  value
    .toLocaleLowerCase()
    .replace(/\u0451/g, '\u0435')
    .trim()

export function searchSettings(
  query: string,
  translate: (key: string, options?: Record<string, unknown>) => string
): SettingsSearchResult[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const matches = (text: string) =>
    words.every((word) => normalize(text).includes(word))
  const exact: SettingsSearchResult[] = []
  const rows: SettingsSearchResult[] = []
  const suggestions: SettingsSearchResult[] = []
  for (const entry of settingsCatalog) {
    const category = translate(entry.label)
    const aliases =
      settingsAliases[entry.label as keyof typeof settingsAliases] ?? ''
    if (
      matches(category) ||
      (entry.formerLabel && matches(`${category} ${translate(entry.formerLabel)}`))
    ) {
      exact.push({ entry, title: category })
      continue
    }
    if (matches(`${category} ${entry.aliases} ${aliases}`))
      suggestions.push({ entry, title: category })

    const labels = new Set<string>()
    for (const key of [
      ...entry.settings,
      ...(settingsSearchFields[entry.path] ?? []),
    ]) {
      const title = translate(key, { defaultValue: '' })
      if (!title || title === key || labels.has(title)) continue
      labels.add(title)
      const result = { entry, title, row: title }
      if (matches(title)) {
        exact.push(result)
        continue
      }
      const description =
        translate(key + 'Desc', { defaultValue: '' }) ||
        translate(key + 'Description', { defaultValue: '' })
      if (matches(`${category} ${title} ${description}`)) rows.push(result)
    }
  }
  // Prefer a named setting over an alias, e.g. “token” opens the token row.
  const direct = [...exact, ...rows]
  return [
    ...direct,
    ...suggestions.filter(
      ({ entry }) => !direct.some((row) => row.entry === entry)
    ),
  ]
}

export function settingsEntryForPath(path: string): SettingsEntry {
  const clean = path.replace(/\/+$/, '')
  // The legacy deep link has no sidebar row of its own.
  if (clean === route.settings.extensions) {
    return {
      path: route.settings.extensions,
      label: 'settings:extensions.title',
      Icon: Puzzle,
      group: 'models',
      aliases: '',
      settings: [],
    } satisfies SettingsEntry
  }
  const category = clean === route.settings.mcp_servers ? '/connectors' : clean
  return categories.find((entry) => entry.path === category) ?? categories[0]
}
