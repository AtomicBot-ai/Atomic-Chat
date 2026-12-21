import { createRootRoute, Outlet, useRouterState } from '@tanstack/react-router'
// import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'

import DialogAppUpdater from '@/containers/dialogs/AppUpdater'
import BackendUpdater from '@/containers/dialogs/BackendUpdater'
import AtomicEngineInstallBanner from '@/containers/dialogs/AtomicEngineInstallBanner'
import EngineUpdateBanner from '@/containers/dialogs/EngineUpdateBanner'
import ModelLoadSnackbar from '@/containers/ModelLoadSnackbar'
import SuboptimalBackendDialog from '@/containers/dialogs/SuboptimalBackendDialog'
import { Fragment } from 'react/jsx-runtime'
import { ThemeProvider } from '@/providers/ThemeProvider'
import { InterfaceProvider } from '@/providers/InterfaceProvider'
import { KeyboardShortcutsProvider } from '@/providers/KeyboardShortcuts'
import { DataProvider } from '@/providers/DataProvider'
import { DeferredFirstSendProvider } from '@/providers/DeferredFirstSendProvider'
import { route } from '@/constants/routes'
import { ExtensionProvider } from '@/providers/ExtensionProvider'
import { ToasterProvider } from '@/providers/ToasterProvider'
// import { useAnalytic } from '@/hooks/useAnalytic'
// import { PromptAnalytic } from '@/containers/analytics/PromptAnalytic'
import { useOnboardingModelReminder } from '@/hooks/useOnboardingModelReminder'
import { PromptOnboardingModel } from '@/containers/PromptOnboardingModel'
import { RemoteRequestNotice } from '@/containers/account/remote/RemoteRequestNotice'
import { DownloadManagement } from '@/containers/DownloadManegement'
import { OnboardingRuntime } from '@/containers/onboarding/OnboardingRuntime'
import { isOnboardingOnScreen } from '@/lib/onboarding'
import { AnalyticProvider } from '@/providers/AnalyticProvider'
import { useLeftPanel } from '@/hooks/useLeftPanel'
import { useApiGitHubStarPrompt } from '@/hooks/useGitHubStarPrompt'
import { useTrayStatusSync } from '@/hooks/useTrayStatusSync'
import { useRemoteAccessSync } from '@/hooks/useRemoteAccessSync'
import { useAccountRemoteSync } from '@/hooks/useAccountRemoteSync'
import { useManagedEnvironmentSync } from '@/hooks/useManagedEnvironmentSync'
import { useStrataSync } from '@/hooks/useStrataSync'
import { useFastFlowLmSync } from '@/hooks/useFastFlowLmSync'
import { useEngineVersionsSync } from '@/hooks/useEngineVersionsSync'
import { useSupportChatSync } from '@/hooks/useSupportChatSync'
import ToolApproval from '@/containers/dialogs/ToolApproval'
import AgentSwitchDialog from '@/containers/dialogs/AgentSwitchDialog'
import VoiceSetupDialog from '@/containers/dialogs/VoiceSetupDialog'
import ImageSetupDialog from '@/containers/dialogs/ImageSetupDialog'
import { ImageGenerationProvider } from '@/providers/ImageGenerationProvider'
import { VideoGenerationProvider } from '@/providers/VideoGenerationProvider'
import { TranslationProvider } from '@/i18n/TranslationContext'
import AttachmentIngestionDialog from '@/containers/dialogs/AttachmentIngestionDialog'
import WhatsNewDialog from '@/containers/dialogs/WhatsNewDialog'
import { useEffect, type CSSProperties } from 'react'
import { useSetupCompleted } from '@/hooks/useSetupCompleted'
import GlobalError from '@/containers/GlobalError'
import * as Sentry from '@sentry/react'
import { GlobalEventHandler } from '@/providers/GlobalEventHandler'
import { StartupBackendCoordinator } from '@/providers/StartupBackendCoordinator'
import { ServiceHubProvider } from '@/providers/ServiceHubProvider'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { SettingsProvider, SettingsWorkspace } from '@/containers/SettingsWorkspace'
import { LeftSidebar } from '@/components/left-sidebar'
import {
  MIN_PAGE_WIDTH,
  NAVIGATION_RAIL_WIDTH,
  WINDOW_TITLEBAR_HEIGHT,
} from '@/lib/navigation'
import { ManagedEngineOperationBar } from '@/containers/managed-engine/ManagedEngineOperationBar'

export const Route = createRootRoute({
  component: RootLayout,
  errorComponent: ({ error }) => {
    // ATO-113: router-level errors also reach Sentry (the ErrorBoundary in
    // main.tsx wraps RouterProvider, but TanStack renders this component
    // itself, so capture explicitly here too).
    Sentry.captureException(error)
    return <GlobalError error={error} />
  },
})

const AppLayout = () => {
  useApiGitHubStarPrompt()
  const { showOnboardingModelReminder } = useOnboardingModelReminder()
  // The first-run flow takes the whole window, without the navigation, while
  // the providers below keep running for it: downloads, analytics and the
  // image/video stores all work during setup.
  // Decided by the page on screen, not the location: leaving setup for the
  // chat used to remount the setup screen, which re-opened the run and sent
  // the user back to it.
  const onOnboarding = useRouterState({
    select: (state) => isOnboardingOnScreen(state.matches),
  })
  const isLeftPanelOpen = useLeftPanel((state) => state.open)
  const setLeftPanel = useLeftPanel((state) => state.setLeftPanel)
  const sidebarWidth = useLeftPanel((state) => state.width)
  const setLeftPanelWidth = useLeftPanel((state) => state.setLeftPanelWidth)
  // Feeds live server / model / RAM state into the desktop system tray.
  // No-op outside macOS and Windows Tauri builds (see hook implementation).
  useTrayStatusSync()
  // Mirrors the Cloudflare tunnel's status for Settings → Remote & LAN and
  // starts the tunnel with the Local API Server when asked to. No-op wherever
  // there is no Local API Server (mobile, web).
  useRemoteAccessSync()
  // Remote access through the account: an OS notification for a device asking
  // for access while the window is away, and the "<computer> (remote)"
  // providers kept in step. No-op without the accounts flag.
  useAccountRemoteSync()
  // Follows the core's TensorRT-LLM environment and its setup for the whole session, so the
  // provider page finds a running setup as it is. No-op off Linux.
  useManagedEnvironmentSync()
  useFastFlowLmSync()
  useStrataSync()
  // Asks the core about every engine's versions for the update banner and the
  // installed builds lists, again whenever an engine changes. Desktop only.
  useEngineVersionsSync()
  // Follows the support chat's conversation with the team, so a reply raises
  // a notification while the chat is closed. Idle until the first message.
  useSupportChatSync()
  const isSetupCompleted = useSetupCompleted()

  return (
    <div className="bg-neutral-50 dark:bg-background size-full relative">
      <SidebarProvider
        // The navigation shell: a title bar row on top, the icon rail on the
        // left. The sidebar panel and every page offset themselves by these.
        className="app-shell"
        data-onboarding={onOnboarding}
        style={
          {
            '--navigation-rail-width': `${NAVIGATION_RAIL_WIDTH}px`,
            '--window-titlebar-height': `${WINDOW_TITLEBAR_HEIGHT}px`,
          } as CSSProperties
        }
        open={isLeftPanelOpen}
        onOpenChange={setLeftPanel}
        defaultWidth={sidebarWidth}
        onWidthChange={setLeftPanelWidth}
        // Below the page's minimum width the sidebar opens over the page
        // instead of docking; the saved open state and width are kept.
        insetOffset={NAVIGATION_RAIL_WIDTH}
        minInsetWidth={MIN_PAGE_WIDTH}
      >
        <AnalyticProvider />
        {!onOnboarding && <KeyboardShortcutsProvider />}
        <DialogAppUpdater />
        {isSetupCompleted && <BackendUpdater />}
        {/* ATO-528/531: offers a new inference-engine build. Gated on
            the same flag as <BackendUpdater /> — an engine update is
            noise while onboarding is still picking the first one. */}
        {isSetupCompleted && <EngineUpdateBanner />}
        {isSetupCompleted && <AtomicEngineInstallBanner />}
        {/* ATO-530: a load the user is waiting on, top-right — the opposite
            corner from the update banners above, so the two never meet. */}
        {isSetupCompleted && <ModelLoadSnackbar />}
        {/* Unlike the recommendation dialogs above, this dialog only opens
            after ChatInput dispatches a mismatch prompt. Keep it mounted for
            upgraded/legacy users whose setup-completed flag is absent. */}
        {onOnboarding ? (
          <Outlet />
        ) : (
          <>
            <SuboptimalBackendDialog />
            <WhatsNewDialog />
            <SettingsProvider>
              <LeftSidebar />
              <SidebarInset>
                <div className="bg-neutral-50 dark:bg-background size-full">
                  <SettingsWorkspace>
                    <Outlet />
                  </SettingsWorkspace>
                </div>
              </SidebarInset>
            </SettingsProvider>
          </>
        )}

        {/* Analytics consent popup is disabled; Settings → Privacy is still available */}
        {/* {productAnalyticPrompt && <PromptAnalytic />} */}
        {showOnboardingModelReminder && !onOnboarding && (
          <PromptOnboardingModel />
        )}
        {/* A device asking for access to this computer's models, on every
            page but Remote models. Accounts flag only. */}
        {!onOnboarding && <RemoteRequestNotice />}
        {/* ATO-462: mounted once at the root, not inside the sidebar or the
            header. It used to render in one of two places depending on whether
            the left panel was open, so a download's progress moved around the
            screen — or vanished — as the user toggled the sidebar. This is also
            the component that registers the download event listeners, so a
            single mount keeps them registered exactly once. On the setup
            screen it keeps listening but leaves the run's downloads to the
            screen's own strip. */}
        <DownloadManagement hidePanel={onOnboarding} />
        {/* The first run's queue and handoff panel, on every route: its
            downloads carry on whichever page is open. After the routes, so
            the model it selects once a download lands wins over a startup
            default the picker fills in at the same moment. */}
        <OnboardingRuntime />
        {/* Binds the image-generation store to the native plugin for the life
            of the app: a job lives in the plugin, so the run loop and the
            event subscription must outlive the Images page. */}
        <ImageGenerationProvider />
        {/* The video job store, bound once for the same reason; it reads the
            engine and the resident model through the image store. */}
        <VideoGenerationProvider />
      </SidebarProvider>
    </div>
  )
}

const LogsLayout = () => {
  return (
    <Fragment>
      <main className="relative h-svh text-sm antialiased select-text bg-app">
        <div className="flex h-full">
          {/* Main content panel */}
          <div className="h-full flex w-full">
            <div className="bg-background text-foreground border w-full overflow-hidden">
              <Outlet />
            </div>
          </div>
        </div>
      </main>
    </Fragment>
  )
}

function RootLayout() {
  const getInitialLayoutType = () => {
    const pathname = window.location.pathname
    return (
      pathname === route.localApiServerlogs ||
      (pathname === route.systemMonitor &&
        new URLSearchParams(window.location.search).get('section') !== 'settings') ||
      pathname === route.appLogs
    )
  }

  useEffect(() => {
    // Wait for the UI to be fully rendered before hiding the loader
    const hideLoader = () => {
      requestAnimationFrame(() => {
        // Hide the HTML loader
        document.body.classList.add('loaded')

        // Remove the HTML loader element after transition
        const loader = document.getElementById('initial-loader')
        if (loader) {
          setTimeout(() => {
            loader.remove()
          }, 300)
        }
      })
    }

    // Give providers time to initialize and paint
    const timer = setTimeout(hideLoader, 200)

    return () => clearTimeout(timer)
  }, [])

  const IS_LOGS_ROUTE = getInitialLayoutType()

  return (
    <Fragment>
      <ServiceHubProvider>
        <ThemeProvider />
        <InterfaceProvider />
        <ToasterProvider />
        <TranslationProvider>
          <ExtensionProvider>
            <DataProvider />
            <DeferredFirstSendProvider />
            <GlobalEventHandler />
            <ManagedEngineOperationBar />
            <StartupBackendCoordinator />
            {IS_LOGS_ROUTE ? <LogsLayout /> : <AppLayout />}
          </ExtensionProvider>
          {/* <TanStackRouterDevtools position="bottom-right" /> */}
          <ToolApproval />
          <AgentSwitchDialog />
          <VoiceSetupDialog />
          <ImageSetupDialog />
          <AttachmentIngestionDialog />
        </TranslationProvider>
      </ServiceHubProvider>
    </Fragment>
  )
}
