import { describe, expect, it, vi } from 'vitest'
import {
  searchSettings,
  settingsCatalog,
  settingsEntryForPath,
} from './settings-catalog'
import { navigationSection } from './navigation'
import { settingsDestination } from './settings-navigation'
import { settingsSearchFields } from './settings-search-fields'
import i18n from '@/i18n/setup'

vi.mock('@/lib/platform/const', () => ({
  PlatformFeatures: {
    systemIntegrations: true,
    voiceInput: true,
    mediaGeneration: true,
    hardwareMonitoring: true,
    localApiServer: true,
    httpsProxy: true,
    remoteAccess: true,
  },
}))

describe('settings discovery', () => {
  it.each([
    'Import chats',
    'Chat history',
    'Import chat history',
    'Codex',
    'Claude Code',
    'Импорт чатов',
    'История чатов',
  ])('finds %s under Conversations', (query) => {
    expect(searchSettings(query, i18n.t)[0]).toMatchObject({
      title: 'Import chats',
      entry: { path: '/settings/chat-history', group: 'conversation' },
    })
  })
  it.each([
    ['ru', 'История чатов', 'Импорт чатов'],
    ['fr', 'Historique des discussions', 'Importer des discussions'],
  ])('keeps the previous label searchable in %s', (language, query, title) => {
    const previous = i18n.language
    try {
      i18n.changeLanguage(language)
      expect(searchSettings(query, i18n.t)[0]).toMatchObject({
        title,
        entry: { path: '/settings/chat-history' },
      })
    } finally {
      i18n.changeLanguage(previous)
    }
  })
  it('searches actual preferences rather than only category labels', () => {
    const results = searchSettings('Font Size', i18n.t)
    expect(
      results.some(
        (result) =>
          result.entry.path === '/settings/interface' &&
          result.row === i18n.t('settings:interface.fontSize')
      )
    ).toBe(true)
    expect(searchSettings('huggingface', i18n.t)[0]).toMatchObject({
      entry: { path: '/settings/storage' },
      row: 'HuggingFace Token',
    })
  })
  it('uses localized labels for each indexed setting', () => {
    for (const entry of settingsCatalog) {
      for (const key of [
        entry.label,
        ...entry.settings,
        ...(settingsSearchFields[entry.path] ?? []),
      ]) {
        expect(i18n.t(key, { defaultValue: '' }), key).toEqual(
          expect.stringMatching(/\S/)
        )
      }
    }
  })
  it.each([
    ['/settings/voice', 'models'],
    ['/settings/media', 'models'],
    ['/settings/local-api-server', 'server'],
    ['/settings/remote-lan', 'server'],
    ['/settings/https-proxy', 'server'],
    ['/system-monitor', 'settings'],
  ])('keeps the original entry point for %s', (path, section) => {
    expect(navigationSection(path)).toBe(section)
    const destination = settingsDestination(path)
    expect(
      navigationSection(
        destination.to,
        new URLSearchParams(destination.search).toString()
      )
    ).toBe('settings')
  })
  it('supports bilingual aliases and all query words', () => {
    expect(
      searchSettings('прокси', i18n.t).some(
        (result) => result.entry.path === '/settings/https-proxy'
      )
    ).toBe(true)
    expect(
      searchSettings('memory device', i18n.t).some(
        (result) => result.entry.path === '/settings/hardware'
      )
    ).toBe(true)
    expect(searchSettings('font nonexistent', i18n.t)).toEqual([])
    expect(searchSettings('  ', i18n.t)).toEqual([])
  })
  it('keeps existing deep links and groups network details under Connections', () => {
    for (const path of [
      '/settings/general',
      '/settings/assistant',
      '/settings/extensions',
      '/settings/privacy',
      '/settings/https-proxy',
      '/connectors',
      '/skills',
    ])
      expect(settingsEntryForPath(path).path).toBe(path)
    expect(settingsEntryForPath('/settings/mcp-servers').path).toBe(
      '/connectors'
    )
    expect(settingsEntryForPath('/settings/https-proxy/').parent).toBe(
      '/settings/connections'
    )
    expect(new Set(settingsCatalog.map((entry) => entry.path)).size).toBe(
      settingsCatalog.length
    )
  })
})
