import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, Search } from '@/components/icons/lucide'
import { useSidebar } from '@/components/ui/sidebar'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPathActive, navigationSection } from '@/lib/navigation'
import {
  searchSettings,
  settingsEntryForPath,
  type SettingsSearchResult,
} from '@/lib/settings-catalog'
import {
  SettingsCategoryContext,
  SettingsSearchContext,
} from '@/lib/settings-context'
import { settingsDestination } from '@/lib/settings-navigation'

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { pathname, searchStr, href } = useLocation()
  const navigate = useNavigate()
  const previous = useRef<string>(route.home)
  const active = navigationSection(pathname, searchStr) === 'settings'
  useEffect(() => {
    if (!active && pathname !== route.onboarding) previous.current = href
  }, [active, href, pathname])
  const { isMobile, compact, setOpen, setOpenMobile } = useSidebar()
  const [query, setQuery] = useState('')
  const [focusSearch, setFocusSearch] = useState(false)
  const [target, setTarget] = useState<SettingsSearchResult>()
  const results = useMemo(() => searchSettings(query, t), [query, t])

  useEffect(() => {
    if (!active) return
    const find = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF')
      )
        return
      event.preventDefault()
      if (isMobile) setOpenMobile(true)
      else setOpen(true)
      setFocusSearch(true)
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [active, isMobile, setOpen, setOpenMobile])

  useEffect(() => {
    setQuery('')
    setFocusSearch(false)
    setTarget((current) =>
      current && active && isPathActive(pathname, current.entry.path)
        ? current
        : undefined
    )
  }, [active, pathname])

  const select = (result?: SettingsSearchResult) => {
    setQuery('')
    setTarget(result)
    if (isMobile) setOpenMobile(false)
    else if (compact) setOpen(false)
  }

  return (
    <SettingsSearchContext.Provider
      value={{
        query,
        setQuery: (next) => {
          setTarget(undefined)
          setQuery(next)
        },
        results,
        select,
        focusSearch,
        didFocus: () => setFocusSearch(false),
        returnToPrevious: () => void navigate({ href: previous.current }),
      }}
    >
      <SearchTarget.Provider value={target}>{children}</SearchTarget.Provider>
    </SettingsSearchContext.Provider>
  )
}

export function SettingsResults() {
  const { t } = useTranslation()
  const { results, select } = useContext(SettingsSearchContext)
  return (
    <div className="settings-search-results" aria-live="polite">
      {results.length ? (
        results.map((result) => {
          const { entry, title, row } = result
          return (
            <Link
              key={entry.path + title}
              {...settingsDestination(entry.path)}
              onClick={(event) => {
                if (
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey
                )
                  select(result)
              }}
            >
              <entry.Icon size={18} aria-hidden />
              <span>
                <strong>{title}</strong>
                {row && <small>{t(entry.label)}</small>}
              </span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          )
        })
      ) : (
        <div className="settings-no-results">
          <Search size={26} aria-hidden />
          <h3>{t('common:settingsWindow.searchEmpty')}</h3>
          <p>{t('common:settingsWindow.searchEmptyHint')}</p>
        </div>
      )}
    </div>
  )
}

const SearchTarget = createContext<SettingsSearchResult | undefined>(undefined)

// Use the committed route so an in-flight lazy import cannot retitle the old form.
export function SettingsWorkspace({ children }: { children: ReactNode }) {
  const location = useRouterState({
    select: (state) => {
      const current = state.matches.at(-1)
      return {
        pathname: current?.pathname ?? state.location.pathname,
        searchStr:
          current &&
          'section' in current.search &&
          current.search.section === 'settings'
            ? '?section=settings'
            : '',
      }
    },
    structuralSharing: true,
  })
  const section = navigationSection(location.pathname, location.searchStr)
  // Shared forms keep the sidebar of their source while using one page layout.
  const fromModels = section === 'models' && (
    isPathActive(location.pathname, route.settings.media) ||
    isPathActive(location.pathname, route.settings.voice)
  )
  if (section !== 'settings' && !fromModels) return children
  return (
    <SettingsDetail pathname={location.pathname} fromModels={fromModels}>
      {children}
    </SettingsDetail>
  )
}

export function SettingsDetail({
  pathname,
  children,
  fromModels = false,
}: {
  pathname: string
  fromModels?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { query, setQuery, returnToPrevious } = useContext(
    SettingsSearchContext
  )
  const target = useContext(SearchTarget)
  const { compact, isMobile } = useSidebar()
  const searching = !fromModels && Boolean(query.trim()) && !compact && !isMobile
  const entry = settingsEntryForPath(pathname)
  const label = t(entry.label)
  const main = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const positions = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    const node = main.current
    if (!node) return
    const saved = positions.current
    node.scrollTop = searching ? 0 : (saved.get(pathname) ?? 0)
    if (!searching && (target || !document.activeElement?.closest('.settings-search')))
      heading.current?.focus({ preventScroll: true })
    return () => {
      if (!searching) saved.set(pathname, node.scrollTop)
    }
  }, [pathname, searching, target])

  useEffect(() => {
    const node = main.current
    if (
      !node ||
      searching ||
      !target?.row ||
      !isPathActive(pathname, target.entry.path)
    )
      return
    // Extension controls and hardware details can arrive after the route mounts.
    let highlighted: HTMLElement | undefined
    const observer = new MutationObserver(find)
    function find() {
      const row = Array.from(
        node!.querySelectorAll<HTMLElement>(
          '[data-setting-label], [data-card-title], .sp-field, .sp-row, .sp-panel[aria-label], input[aria-label]'
        )
      ).find(
        (el) =>
          (
            el.dataset.settingLabel ??
            el.getAttribute('aria-label') ??
            (el.hasAttribute('data-card-title')
              ? el.textContent
              : el.firstElementChild?.textContent)
          )?.trim() === target?.row
      )
      if (!row) return
      observer.disconnect()
      const details = row.closest('details')
      if (details) details.open = true
      highlighted = row
      if (row.tabIndex < 0) row.tabIndex = -1
      row.dataset.settingsHighlight = 'true'
      row.scrollIntoView({ block: 'center', behavior: 'instant' })
      row.focus({ preventScroll: true })
    }
    observer.observe(node, { childList: true, subtree: true })
    find()
    const clear = () => {
      observer.disconnect()
      if (highlighted) delete highlighted.dataset.settingsHighlight
    }
    const timer = window.setTimeout(clear, 2400)
    return () => {
      clearTimeout(timer)
      clear()
    }
  }, [pathname, searching, target])

  return (
    <div className="settings-detail settings-surface">
      <header className="settings-detail-header">
        {searching && (
          <button
            type="button"
            className="settings-back"
            onClick={() => {
              setQuery('')
              document.querySelector<HTMLInputElement>('.settings-search input')?.focus()
            }}
            aria-label={t('common:back')}
          >
            <ChevronLeft size={18} />
          </button>
        )}
        {!fromModels && !searching && !entry.parent && returnToPrevious && (
          <button
            type="button"
            className="settings-back"
            onClick={returnToPrevious}
            aria-label={t('common:back')}
          >
            <ChevronLeft size={18} />
          </button>
        )}
        {!searching && entry.parent && (
          <Link
            className="settings-back"
            {...settingsDestination(entry.parent)}
            aria-label={t(
              entry.parent === route.account.index
                ? 'common:settingsWindow.backToAccount'
                : 'common:settingsWindow.back'
            )}
          >
            <ChevronLeft size={18} />
          </Link>
        )}
        <h2 className="settings-page-title" ref={heading} tabIndex={-1}>
          {searching ? t('common:settingsWindow.searchResults') : label}
        </h2>
      </header>
      <div className="settings-main" ref={main}>
        <div className="settings-content-column">
          {searching && <SettingsResults />}
          <section
            className="settings-category settings-category-body"
            data-category-path={entry.path}
            aria-label={label}
            hidden={searching}
          >
            <SettingsCategoryContext.Provider value={label}>
              {children}
            </SettingsCategoryContext.Provider>
          </section>
        </div>
      </div>
    </div>
  )
}
