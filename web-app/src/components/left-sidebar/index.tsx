import { AppLogo } from '@/components/AppLogo'
import { useRef } from 'react'
import {
  AudioLines,
  Image,
  NewChat,
  Search,
  Video,
} from '@/components/icons/navigation'
import { useSidebarPeek } from './use-sidebar-peek'
import {
  startNewChat,
  projectDestination,
  useChatMode,
  type ChatMode,
} from '@/lib/pi/navigation'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  Activity,
  Blocks,
  Cloud,
  Cpu,
  Download,
  Network,
  Server,
  Settings2,
  Shield,
  Wifi,
} from '@/components/icons/lucide'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'
import { useProjectDialog } from '@/hooks/useProjectDialog'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { useThreadManagement } from '@/hooks/useThreadManagement'
import AddProjectDialog from '@/containers/dialogs/AddProjectDialog'
import { SearchDialog } from '@/containers/dialogs/SearchDialog'
import { ServerControlPanel } from '@/containers/ServerControlPanel'
import { SettingsNavigation } from '@/containers/SettingsMenu'
import { NavChats } from './NavChats'
import { NavPinned } from './NavPinned'
import { NavProjects } from './NavProjects'
import { NavServerAgents } from './NavServerAgents'
import { NavGroupLabel, NavRow } from './NavRow'
import { ScheduledNavRow } from './ScheduledNavRow'
import { MemoryPressureNotice } from '@/providers/MemoryPressureNotice'
import { ResourceStatus } from './ResourceStatus'
import { DownloadStatus } from './SidebarUtilities'
import { NavigationRail } from './NavigationRail'
import { isPathActive, navigationSection } from '@/lib/navigation'
import { WindowTitlebar } from './WindowTitlebar'
import { cn } from '@/lib/utils'

function WorkspaceNavigation({
  mode,
  onCreateProject,
}: {
  mode: ChatMode
  onCreateProject: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const media =
    mode === 'chat' && PlatformFeatures[PlatformFeature.MEDIA_GENERATION]
  const audio =
    mode === 'chat' && PlatformFeatures[PlatformFeature.AUDIO_GENERATION]

  return (
    <>
      <SidebarMenu data-workspace-actions className="px-2">
        <SidebarMenuItem>
          <SidebarMenuButton
            className="font-medium"
            onClick={() => navigate({ to: startNewChat(mode) })}
          >
            <NewChat size={18} />
            <span>
              {mode === 'agent' ? t('chat:pi.new') : t('common:newChat')}
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {IS_TAURI && (IS_MACOS || IS_LINUX || IS_WINDOWS) && (
          <ScheduledNavRow active={isPathActive(pathname, '/scheduled')} />
        )}
        {/* Local image and video generation need the native plugin that
            supervises sd-server, so the rows are gated rather than shown and
            then refused. */}
        {media && (
          <NavRow
            to={route.images.index}
            label={t('common:images')}
            icon={<Image size={18} />}
            active={isPathActive(pathname, route.images.index, true)}
            testId="images-link"
          />
        )}
        {media && (
          <NavRow
            to={route.videos.index}
            label={t('common:video')}
            icon={<Video size={18} />}
            active={isPathActive(pathname, route.videos.index, true)}
            testId="videos-link"
          />
        )}
        {audio && (
          <NavRow
            to={route.audios.index}
            label={t('common:audios')}
            icon={<AudioLines size={18} />}
            active={isPathActive(pathname, route.audios.index, true)}
            testId="audios-link"
          />
        )}
      </SidebarMenu>
      <NavPinned mode={mode} />
      <NavProjects mode={mode} onCreate={onCreateProject} />
      <NavChats mode={mode} />
    </>
  )
}

function ServerNavigation() {
  const { t } = useTranslation()
  const { pathname } = useLocation()

  return (
    <>
      {PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] && (
        <ServerControlPanel />
      )}
      <SidebarMenu className="px-2">
        <NavRow
          to={route.api.index}
          label={t('common:navigation.overview')}
          icon={<Server size={16} />}
          active={isPathActive(pathname, route.api.index)}
        />
        <NavRow
          to={route.api.activity}
          label={t('common:navigation.activity')}
          icon={<Activity size={16} />}
          active={isPathActive(pathname, route.api.activity)}
        />
        {PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] && (
          <>
            <NavRow
              to={route.settings.local_api_server}
              label={t('common:navigation.configuration')}
              icon={<Settings2 size={16} />}
              active={isPathActive(pathname, route.settings.local_api_server)}
            />
            <NavRow
              to={route.settings.remote_lan}
              label={t('common:navigation.remoteAccess')}
              icon={<Wifi size={16} />}
              active={isPathActive(pathname, route.settings.remote_lan)}
            />
          </>
        )}
        {PlatformFeatures[PlatformFeature.HTTPS_PROXY] && (
          <NavRow
            to={route.settings.https_proxy}
            label={t('common:https_proxy')}
            icon={<Shield size={16} />}
            active={isPathActive(pathname, route.settings.https_proxy)}
          />
        )}
      </SidebarMenu>
      <NavServerAgents />
    </>
  )
}

function ModelsNavigation() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const onHub = isPathActive(pathname, route.hub.index)
  // The overview, each engine's page and the Media and Voice pages.
  const onEngines =
    isPathActive(pathname, route.settings.model_providers, true) ||
    isPathActive(pathname, route.settings.media) ||
    isPathActive(pathname, route.settings.voice)

  return (
    <>
      <SidebarMenu className="px-2">
        <NavRow
          to={route.downloads}
          label={t('common:downloads')}
          icon={<Download size={16} />}
          active={isPathActive(pathname, route.downloads)}
        />
      </SidebarMenu>
      <NavGroupLabel>{t('common:navigation.discover')}</NavGroupLabel>
      <SidebarMenu className="px-2">
        <NavRow
          to={route.hub.index}
          label={t('common:navigation.localModels')}
          icon={<Blocks size={16} />}
          active={onHub}
        />
        <NavRow
          to={route.cloud.index}
          label={t('common:navigation.cloudProviders')}
          icon={<Cloud size={16} />}
          active={isPathActive(pathname, route.cloud.index)}
        />
        <NavRow
          to={route.endpoints.index}
          label={t('common:navigation.customEndpoint')}
          icon={<Network size={16} />}
          active={isPathActive(pathname, route.endpoints.index)}
        />
        <NavRow
          to={route.settings.model_providers}
          label={t('common:navigation.inferenceEngines')}
          icon={<Cpu size={16} />}
          active={onEngines}
        />
      </SidebarMenu>
    </>
  )
}

const SECTION_TITLES = {
  chat: 'common:navigation.workspace',
  server: 'common:navigation.server',
  models: 'common:navigation.modelsHub',
  settings: 'common:settings',
} as const

/**
 * The navigation shell: the icon rail picks a section, the floating sidebar
 * shows its navigation, and the toolbar above the panel holds the toggle.
 */
function visibleResources(section: string, mode: ChatMode) {
  return (
    (section !== 'chat' || mode === 'agent') &&
    PlatformFeatures[PlatformFeature.HARDWARE_MONITORING]
  )
}

export function LeftSidebar() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname, searchStr } = useLocation()
  const section = navigationSection(pathname, searchStr)
  const { addFolder } = useThreadManagement()
  const projectDialogOpen = useProjectDialog((state) => state.open)
  const setProjectDialogOpen = useProjectDialog((state) => state.setOpen)
  const { open: searchOpen, setOpen: setSearchOpen } = useSearchDialog()
  // In a window too narrow to dock it, the open sidebar lies over the page,
  // so it has to stack above the page's own raised layers.
  const { compact, isMobile, setOpenMobile, open: sidebarOpen } = useSidebar()

  const savedMode = useChatMode((state) => state.mode)
  const mediaPage = ['/images', '/videos', '/audios'].some((path) =>
    isPathActive(pathname, path, true)
  )
  const mode = mediaPage ? 'chat' : savedMode
  const showResources = visibleResources(section, mode)
  const canPeek = !isMobile && !sidebarOpen
  const peek = useSidebarPeek(canPeek)
  const visibleSection =
    peek.section === 'agent' ? 'chat' : (peek.section ?? section)
  const visibleMode =
    peek.section === 'agent' || peek.section === 'chat' ? peek.section : mode
  const projectMode = useRef<ChatMode | undefined>(undefined)

  const handleCreateProject = async (name: string, assistantId?: string) => {
    const project = await addFolder(name, assistantId)
    setProjectDialogOpen(false)
    navigate(projectDestination(project.id, projectMode.current ?? mode))
    projectMode.current = undefined
    return project.id
  }

  return (
    <>
      {PlatformFeatures[PlatformFeature.HARDWARE_MONITORING] && (
        <MemoryPressureNotice />
      )}
      <NavigationRail
        mode={mode}
        showResources={showResources}
        section={section}
        onSectionHover={canPeek ? peek.enter : undefined}
        onSelectSection={peek.close}
        onLeave={canPeek ? peek.leave : undefined}
        peekedSection={peek.state === 'open' ? peek.section : undefined}
      />
      <WindowTitlebar mode={mode} section={section} onSearch={() => setSearchOpen(true)} />
      <div
        ref={peek.shell}
        className={cn(
          'relative shrink-0',
          (compact && sidebarOpen) || peek.state ? 'z-[45]' : 'z-30'
        )}
      >
        <Sidebar
          variant="floating"
          collapsible="offcanvas"
          className="context-sidebar-panel"
          peek={peek.state}
          onPointerLeave={
            peek.state === 'open'
              ? (event) => {
                  if (event.pointerType === 'mouse')
                    peek.leave(event.relatedTarget)
                }
              : undefined
          }
          onPeekClose={peek.close}
        >
          <SidebarHeader
            className={cn(
              'px-4 pt-1 pb-4',
              visibleSection === 'settings' && 'sidebar-settings-heading'
            )}
          >
            <div className="flex h-6 items-center justify-between">
              <h2 className="min-w-0 truncate text-lg font-semibold">
                {visibleSection === 'settings' ? (
                  t(SECTION_TITLES.settings)
                ) : (
                  <AppLogo />
                )}
              </h2>
              {isMobile && visibleSection === 'chat' && (
                <button
                  type="button"
                  aria-label={t('common:navigation.searchChats')}
                  title={t('common:navigation.searchChats')}
                  aria-haspopup="dialog"
                  aria-expanded={searchOpen}
                  onClick={() => {
                    setOpenMobile(false)
                    setSearchOpen(true)
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-foreground/8"
                >
                  <Search size={16} />
                </button>
              )}
            </div>
          </SidebarHeader>
          <SidebarContent
            // Rows measure the sidebar's width (`@…/sidebar`) to decide what
            // fits beside a name.
            className={cn(
              '@container/sidebar',
              visibleSection !== 'settings' && 'mask-b-from-95%'
            )}
            aria-label={t(SECTION_TITLES[visibleSection])}
          >
            {visibleSection === 'chat' && (
              <WorkspaceNavigation
                mode={visibleMode}
                onCreateProject={() => {
                  projectMode.current = visibleMode
                  setProjectDialogOpen(true)
                }}
              />
            )}
            {visibleSection === 'server' && <ServerNavigation />}
            {visibleSection === 'models' && <ModelsNavigation />}
            {visibleSection === 'settings' && <SettingsNavigation />}
          </SidebarContent>
          <SidebarFooter
            className="sidebar-status-footer"
            data-docked={(!compact && !isMobile) || undefined}
          >
            {(sidebarOpen || isMobile) && (
              <>
                {showResources && <ResourceStatus />}
                <DownloadStatus />
              </>
            )}
          </SidebarFooter>
          <SidebarRail
            aria-label={t('common:navigation.resizeSidebar')}
            title={t('common:navigation.resizeSidebarHint')}
          />
        </Sidebar>
      </div>
      <AddProjectDialog
        open={projectDialogOpen}
        onOpenChange={(open) => {
          if (!open) projectMode.current = undefined
          setProjectDialogOpen(open)
        }}
        editingKey={null}
        onSave={handleCreateProject}
      />
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </>
  )
}
