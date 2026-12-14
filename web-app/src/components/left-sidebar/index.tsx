import { startNewChat, projectDestination, useChatMode } from '@/lib/pi/navigation'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  Activity,
  CalendarClock,
  AudioLines,
  Blocks,
  CircleUserRound,
  Clapperboard,
  Cloud,
  Cpu,
  Download,
  Image,
  MessageCircle,
  Network,
  RadioTower,
  Search,
  Settings2,
  Shield,
  Wifi,
  Workflow,
} from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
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
import { NavigationRail } from './NavigationRail'
import { isPathActive, navigationSection } from '@/lib/navigation'
import { WindowTitlebar } from './WindowTitlebar'
import { cn } from '@/lib/utils'

function WorkspaceNavigation({
  onCreateProject,
}: {
  onCreateProject: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const mode = useChatMode(s => s.mode)
  const media = mode === 'chat' && PlatformFeatures[PlatformFeature.MEDIA_GENERATION]
  const audio = mode === 'chat' && PlatformFeatures[PlatformFeature.AUDIO_GENERATION]

  return (
    <>
      <SidebarMenu className="px-2">
        <SidebarMenuItem>
          <SidebarMenuButton
            className="font-medium"
            onClick={() => navigate({ to: startNewChat() })}
          >
            <MessageCircle size={16} />
            <span>{mode === 'agent' ? t('chat:pi.new') : t('common:newChat')}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {IS_TAURI && (IS_MACOS || IS_LINUX || IS_WINDOWS) && (
          <NavRow
            to="/scheduled"
            label={t('chat:scheduled.title')}
            icon={<CalendarClock size={16} />}
            active={isPathActive(pathname, '/scheduled')}
          />
        )}
        {/* Local image and video generation need the native plugin that
            supervises sd-server, so the rows are gated rather than shown and
            then refused. */}
        {media && (
          <NavRow
            to={route.images.index}
            label={t('common:images')}
            icon={<Image size={16} />}
            active={isPathActive(pathname, route.images.index, true)}
            testId="images-link"
          />
        )}
        {media && (
          <NavRow
            to={route.videos.index}
            label={t('common:video')}
            icon={<Clapperboard size={16} />}
            active={isPathActive(pathname, route.videos.index, true)}
            testId="videos-link"
          />
        )}
        {audio && (
          <NavRow
            to={route.audios.index}
            label={t('common:audios')}
            icon={<AudioLines size={16} />}
            active={isPathActive(pathname, route.audios.index, true)}
            testId="audios-link"
          />
        )}
      </SidebarMenu>
      <NavPinned />
      <NavProjects onCreate={onCreateProject} />
      <NavChats />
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
          icon={<RadioTower size={16} />}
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

function AccountNavigation() {
  const { t } = useTranslation()
  const { pathname } = useLocation()

  return (
    <SidebarMenu className="px-2">
      <NavRow
        to={route.account.index}
        label={t('common:navigation.overview')}
        icon={<CircleUserRound size={16} />}
        active={isPathActive(pathname, route.account.index)}
      />
      <NavRow
        to={route.account.remote}
        label={t('common:navigation.remoteModels')}
        icon={<Workflow size={16} />}
        active={isPathActive(pathname, route.account.remote)}
        testId="account-remote-link"
      />
    </SidebarMenu>
  )
}

const SECTION_TITLES = {
  chat: 'common:navigation.workspace',
  server: 'common:navigation.server',
  models: 'common:navigation.modelsHub',
  account: 'common:navigation.account',
  settings: 'common:settings',
} as const

/**
 * The navigation shell: the icon rail picks a section, the floating sidebar
 * shows that section's navigation, and the title bar row above both holds the
 * sidebar toggle.
 */
export function LeftSidebar() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const section = navigationSection(pathname)
  const { addFolder } = useThreadManagement()
  const projectDialogOpen = useProjectDialog((state) => state.open)
  const setProjectDialogOpen = useProjectDialog((state) => state.setOpen)
  const { open: searchOpen, setOpen: setSearchOpen } = useSearchDialog()
  // In a window too narrow to dock it, the open sidebar lies over the page,
  // so it has to stack above the page's own raised layers.
  const { compact, open: sidebarOpen } = useSidebar()

  const handleCreateProject = async (name: string, assistantId?: string) => {
    const project = await addFolder(name, assistantId)
    setProjectDialogOpen(false)
    navigate(projectDestination(project.id, useChatMode.getState().mode))
    return project.id
  }

  return (
    <>
      <NavigationRail section={section} />
      <WindowTitlebar section={section} />
      <div
        className={cn('relative', compact && sidebarOpen ? 'z-[45]' : 'z-30')}
      >
        <Sidebar variant="floating" collapsible="offcanvas">
          <SidebarHeader className="gap-0 px-3 pb-2 pt-3">
            <div className="flex items-center justify-between px-1 pb-1">
              <h2 className="font-studio truncate text-lg font-semibold">
                {t(SECTION_TITLES[section])}
              </h2>
              {section === 'chat' && (
                <button
                  type="button"
                  aria-label={t('common:navigation.searchChats')}
                  title={t('common:navigation.searchChats')}
                  onClick={() => setSearchOpen(true)}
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
            className="@container/sidebar mask-b-from-95%"
            aria-label={t(SECTION_TITLES[section])}
          >
            {section === 'chat' && (
              <WorkspaceNavigation
                onCreateProject={() => setProjectDialogOpen(true)}
              />
            )}
            {section === 'server' && <ServerNavigation />}
            {section === 'models' && <ModelsNavigation />}
            {section === 'account' && <AccountNavigation />}
            {section === 'settings' && <SettingsNavigation />}
          </SidebarContent>
          <SidebarRail
            aria-label={t('common:navigation.resizeSidebar')}
            title={t('common:navigation.resizeSidebarHint')}
          />
        </Sidebar>
      </div>
      <AddProjectDialog
        open={projectDialogOpen}
        onOpenChange={setProjectDialogOpen}
        editingKey={null}
        onSave={handleCreateProject}
      />
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </>
  )
}
