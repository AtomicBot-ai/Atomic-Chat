import { AgentRailIcon } from '@/components/icons/robot-head'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { spring } from 'motion'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import {
  CircleHelp,
  Github,
  Mail,
  MessageCircle,
  Settings,
} from '@/components/icons/lucide'
import { Home, Models, Server } from '@/components/icons/navigation'
import { IconBrandDiscord } from '@/components/icons/tabler'
import { cn } from '@/lib/utils'
import type { NavigationSection } from '@/lib/navigation'
import { useThreads } from '@/hooks/useThreads'
import {
  homeFor,
  threadRoute,
  useChatMode,
  type ChatMode,
} from '@/lib/pi/navigation'
import { currentDesktopPlatform } from '@/constants/integrations'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useSidebar } from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { SupportChatSheet } from '@/containers/support/SupportChatSheet'
import { useSupportChatStore } from '@/stores/support-chat-store'
import type { PeekSection } from './use-sidebar-peek'
import { ResourceStatus } from './ResourceStatus'
import { SidebarAccount, DownloadStatus } from './SidebarUtilities'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'

const DISCORD_URL = 'https://discord.com/invite/8wGSsvmg4V'
const NEW_ISSUE_URL = 'https://github.com/AtomicBot-ai/Atomic-Chat/issues/new'
const SUPPORT_EMAIL = 'mailto:support@atomic.chat'

const railButton =
  'relative flex size-8 items-center justify-center rounded-[9px] text-muted-foreground transition-colors hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const railButtonActive = 'bg-black/10 text-sidebar-foreground dark:bg-white/12'

const helpItem =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-foreground/8 focus-visible:bg-foreground/8 focus-visible:outline-none [&>svg]:shrink-0 [&>svg]:opacity-70'

const slideDuration = 320
const slide = globalThis.CSS?.supports?.(
  'transition-timing-function',
  'linear(0, 1)'
)
  ? String(spring(slideDuration / 1000, 0.04))
  : `${slideDuration}ms cubic-bezier(0.2, 0, 0, 1)`

/** Follow the selected link independently of the temporary hover highlight. */
function SectionIndicator({ index }: { index: number }) {
  const shape = useRef<HTMLSpanElement>(null)
  const previous = useRef(index)
  const morph = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = index
    const node = shape.current
    if (!node?.animate) return
    const scale = getComputedStyle(node).scale
    morph.current?.cancel()
    if (
      from < 0 ||
      index < 0 ||
      from === index ||
      document.documentElement.hasAttribute('data-reduce-motion') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const stretch = 1 + Math.min(Math.abs(index - from), 2) * 0.18
    morph.current = node.animate(
      [
        { scale, easing: 'ease-out' },
        {
          scale: `0.97 ${stretch}`,
          offset: 0.29,
          easing: 'cubic-bezier(0.2, 0, 0, 1)',
        },
        { scale: '1' },
      ],
      slideDuration
    )
  }, [index])
  return (
    <span
      aria-hidden
      className="sidebar-section-indicator"
      style={{
        opacity: index < 0 ? 0 : 1,
        transform: `translateY(calc(${Math.max(0, index)} * (100% + 4px)))`,
        transition: `transform ${slide}, opacity 120ms`,
      }}
    >
      <span
        ref={shape}
        className="block size-full rounded-[10px] bg-black/8 dark:bg-white/9"
      />
    </span>
  )
}

function useModeDestination(mode: ChatMode) {
  const threadId = useChatMode((state) =>
    state.mode === mode ? state.threadId : state.otherThreadId
  )
  const thread = useThreads((state) => threadId && state.threads[threadId])
  return thread
    ? { to: threadRoute(thread), params: { threadId: thread.id } }
    : { to: homeFor(mode) }
}

export function NavigationRail({
  section,
  mode: sectionMode,
  showResources,
  peekedSection,
  onSectionHover,
  onSelectSection,
  onLeave,
}: {
  section: NavigationSection
  mode?: ChatMode
  showResources?: boolean
  peekedSection?: PeekSection
  onSelectSection?: () => void
  onSectionHover?: (id: PeekSection) => void
  onLeave?: (relatedTarget: EventTarget | null) => void
}) {
  const { t } = useTranslation()
  const mode = useChatMode((state) => sectionMode ?? state.mode)
  const desktop = currentDesktopPlatform()
  const chat = useModeDestination('chat')
  const agent = useModeDestination('agent')
  const selected = section === 'chat' && desktop ? mode : section
  const sections = desktop
    ? ['chat', 'agent', 'server', 'models']
    : ['chat', 'server', 'models']
  const { pathname, search } = useLocation()
  // Switching tabs inside a project keeps both the project and its current view.
  const project = pathname.startsWith('/project/')
  const projectView =
    project && search.view === 'new' ? { view: 'new' as const } : {}
  const serviceHub = useServiceHub()
  const [helpOpen, setHelpOpen] = useState(false)
  const setSupportOpen = useSupportChatStore((state) => state.setSheetOpen)
  const { setOpen, setOpenMobile, isMobile, open, openMobile } = useSidebar()
  const navigate = useNavigate()
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  useEffect(() => {
    const help = (event: Event) => {
      const bounds = (event as CustomEvent).detail
      if (
        !bounds ||
        ![bounds.x, bounds.y, bounds.width, bounds.height].every(
          Number.isFinite
        )
      )
        return
      setAnchor(new DOMRect(bounds.x, bounds.y, bounds.width, bounds.height))
      setHelpOpen((value) => !value)
    }
    const settings = () => {
      setHelpOpen(false)
      if (section !== 'settings') void navigate({ to: route.settings.general })
      if (isMobile) setOpenMobile(true)
      else setOpen(true)
    }
    window.addEventListener('atomic:open-help', help)
    window.addEventListener('atomic:navigate-settings', settings)
    return () => {
      window.removeEventListener('atomic:open-help', help)
      window.removeEventListener('atomic:navigate-settings', settings)
    }
  }, [navigate, section, isMobile, setOpenMobile, setOpen])
  const [rotation, setRotation] = useState(0)
  const accountsEnabled = PlatformFeatures[PlatformFeature.ACCOUNTS]
  // Selecting Chat or Agent from the other mode keeps the sidebar in place.
  const reveal = () => (isMobile ? setOpenMobile(true) : setOpen(true))

  const openExternal = async (target: string) => {
    setHelpOpen(false)
    try {
      await serviceHub.opener().open(target)
    } catch (error) {
      console.error('Failed to open help link:', error)
      window.open(target, '_blank')
    }
  }

  const item = (
    id: PeekSection,
    label: string,
    destination: {
      to: string
      params?: { threadId: string }
      search?: { mode?: 'agent'; view?: 'new' }
    },
    icon: ReactNode
  ) => (
    <Tooltip key={id}>
      <TooltipTrigger asChild>
        <Link
          {...destination}
          aria-label={label}
          aria-current={selected === id ? 'page' : undefined}
          data-testid={`rail-${id}`}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse' && event.buttons === 0)
              onSectionHover?.(id)
          }}
          data-peeked={peekedSection === id || undefined}
          onClick={
            section === 'chat' && (id === 'chat' || id === 'agent') && id !== mode
              ? onSelectSection
              : reveal
          }
          className={cn(
            railButton,
            selected === id && 'text-sidebar-foreground hover:bg-transparent'
          )}
        >
          {icon}
        </Link>
      </TooltipTrigger>
      {!onSectionHover && (
        <TooltipContent side="right" sideOffset={12}>
          {label}
        </TooltipContent>
      )}
    </Tooltip>
  )

  const openSupportChat = () => {
    setHelpOpen(false)
    setSupportOpen(true)
  }

  return (
    <nav
      aria-label={t('common:navigation.primary')}
      className="navigation-rail relative z-40 -mt-(--window-titlebar-height) flex w-(--navigation-rail-width) shrink-0 flex-col items-center gap-1 overflow-y-auto pt-1.5 pb-2"
    >
      <div
        className="relative flex flex-col gap-1"
        data-sidebar-section-switcher
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') onLeave?.(event.relatedTarget)
        }}
      >
        <SectionIndicator index={sections.indexOf(selected)} />
        {item(
          'chat',
          t('chat:pi.chat'),
          project ? { to: pathname, search: projectView } : chat,
          <Home size={18} />
        )}
        {desktop &&
          item(
            'agent',
            t('chat:pi.agent'),
            project
              ? { to: pathname, search: { ...projectView, mode: 'agent' } }
              : agent,
            <AgentRailIcon
              size={18}
              viewBox="-1.3333 -1.3333 26.6667 26.6667"
              strokeWidth={1.8}
            />
          )}
        {item(
          'server',
          t('common:navigation.server'),
          { to: route.api.index },
          <Server size={18} />
        )}
        {item(
          'models',
          t('common:navigation.modelsHub'),
          { to: route.hub.index },
          <Models size={18} />
        )}
      </div>
      <div className="mt-auto flex flex-col gap-1 [&>a]:size-8 [&>button]:size-8">
        {(isMobile ? !openMobile : !open) && (
          <>
            <DownloadStatus iconOnly />
            {showResources &&
              PlatformFeatures[PlatformFeature.HARDWARE_MONITORING] && (
                <ResourceStatus iconOnly />
              )}
          </>
        )}
        <Popover open={helpOpen} onOpenChange={setHelpOpen}>
          {anchor && (
            <PopoverAnchor
              virtualRef={{ current: { getBoundingClientRect: () => anchor } }}
            />
          )}
          {!accountsEnabled && (
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setAnchor(null)}
                    aria-label={t('common:navigation.help')}
                    className={cn(
                      railButton,
                      helpOpen &&
                        'bg-sidebar-foreground/15 text-sidebar-foreground'
                    )}
                  >
                    <CircleHelp size={20} strokeWidth={1.7} />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12}>
                {t('common:navigation.help')}
              </TooltipContent>
            </Tooltip>
          )}
          <PopoverContent
            // Closing the menu would hand focus back to the Help button, and
            // out of the support chat it just opened.
            onCloseAutoFocus={(event) => {
              if (anchor || useSupportChatStore.getState().sheetOpen)
                event.preventDefault()
            }}
            side="right"
            align="end"
            sideOffset={12}
            className="w-60 rounded-xl p-1.5"
          >
            <div className="px-2.5 py-2 text-xs font-medium text-muted-foreground">
              {t('common:navigation.helpTitle')}
            </div>
            <button
              type="button"
              className={helpItem}
              data-testid="help-chat-with-us"
              onClick={openSupportChat}
            >
              <MessageCircle size={17} />
              <span>{t('common:navigation.chatWithUs')}</span>
            </button>
            <button
              type="button"
              className={helpItem}
              onClick={() => void openExternal(SUPPORT_EMAIL)}
            >
              <Mail size={17} />
              <span>{t('common:navigation.emailSupport')}</span>
            </button>
            <button
              type="button"
              className={helpItem}
              onClick={() => void openExternal(DISCORD_URL)}
            >
              <IconBrandDiscord size={17} />
              <span>{t('common:navigation.discord')}</span>
            </button>
            <button
              type="button"
              className={helpItem}
              onClick={() => void openExternal(NEW_ISSUE_URL)}
            >
              <Github size={17} />
              <span>{t('common:navigation.newGithubIssue')}</span>
            </button>
          </PopoverContent>
        </Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              to={route.settings.general}
              data-testid="rail-settings"
              aria-label={t('common:settings')}
              aria-current={section === 'settings' ? 'page' : undefined}
              className={cn(
                railButton,
                'sidebar-gear',
                section === 'settings' && railButtonActive
              )}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse')
                  setRotation((value) => value + 60)
              }}
              onClick={reveal}
            >
              <Settings
                size={18}
                style={{ rotate: rotation + 'deg' }}
              />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {t('common:settings')}
          </TooltipContent>
        </Tooltip>
        {accountsEnabled && <SidebarAccount onOpen={reveal} />}
      </div>
      {/* Portalled to the body; mounted here with the menu that opens it. */}
      <SupportChatSheet />
    </nav>
  )
}
