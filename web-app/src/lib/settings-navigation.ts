import { navigationSection } from './navigation'

/** Shared forms keep the sidebar of the section they were opened from. */
export function settingsDestination(to: string) {
  return navigationSection(to) === 'settings'
    ? { to }
    : { to, search: { section: 'settings' as const } }
}

export function settingsSectionSearch(search: Record<string, unknown>): {
  section?: 'settings'
} {
  return search.section === 'settings' ? { section: 'settings' } : {}
}
