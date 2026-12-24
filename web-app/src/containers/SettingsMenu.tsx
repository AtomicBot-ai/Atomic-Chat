import { useContext, useLayoutEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { Search, X } from '@/components/icons/lucide'
import { useSidebar } from '@/components/ui/sidebar'
import { NewBadge } from '@/components/left-sidebar/NavRow'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { settingsCatalog, settingsEntryForPath } from '@/lib/settings-catalog'
import { SettingsSearchContext } from '@/lib/settings-context'
import { settingsDestination } from '@/lib/settings-navigation'
import { SettingsResults } from './SettingsWorkspace'

const groups = ['app', 'conversation', 'models', 'system'] as const

export function SettingsNavigation() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { compact, isMobile, open, openMobile } = useSidebar()
  const { query, setQuery, results, select, focusSearch, didFocus } =
    useContext(SettingsSearchContext)
  const input = useRef<HTMLInputElement>(null)
  const connectorsBadgeSeen = useGeneralSetting(
    (state) => state.connectorsBadgeSeen
  )
  const current = settingsEntryForPath(pathname)
  const overlay = compact || isMobile

  useLayoutEffect(() => {
    if (!focusSearch || !(isMobile ? openMobile : open)) return
    input.current?.focus()
    input.current?.select()
    didFocus()
  }, [focusSearch, openMobile, open, isMobile, didFocus])

  return (
    <div className="settings-sidebar settings-surface">
      <div className="settings-search">
        <Search size={16} aria-hidden />
        <input
          ref={input}
          type="search"
          aria-label={t('common:settingsWindow.search')}
          placeholder={t('common:search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              event.stopPropagation()
              setQuery('')
            }
            if (event.key === 'Enter' && results[0]) {
              // Closing the overlay moves focus to the toggle. Prevent Enter
              // from activating that button and reopening it in the same frame.
              event.preventDefault()
              select(results[0])
              void navigate(settingsDestination(results[0].entry.path))
            }
          }}
        />
        {query && (
          <button
            type="button"
            aria-label={t('common:settingsWindow.clearSearch')}
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <nav aria-label={t('common:settingsWindow.categories')}>
        {overlay && query.trim() ? (
          <SettingsResults />
        ) : (
          groups.map((group) => (
            <div className="settings-nav-group" key={group}>
              <h2>{t(`common:settingsWindow.${group}Group`)}</h2>
              {settingsCatalog
                .filter((entry) => entry.group === group && !entry.parent)
                .map(({ path, label, Icon }) => (
                  <Link
                    key={path}
                    {...settingsDestination(path)}
                    className="settings-nav-row"
                    aria-current={
                      (current.parent ?? current.path) === path
                        ? 'page'
                        : undefined
                    }
                    onClick={(event) => {
                      if (
                        !event.metaKey &&
                        !event.ctrlKey &&
                        !event.shiftKey &&
                        !event.altKey
                      )
                        select()
                    }}
                  >
                    <Icon size={20} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{t(label)}</span>
                    {path === '/connectors' && !connectorsBadgeSeen && (
                      <NewBadge />
                    )}
                  </Link>
                ))}
            </div>
          ))
        )}
      </nav>
    </div>
  )
}
