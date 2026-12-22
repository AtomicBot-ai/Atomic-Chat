import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import { AnimatePresence, useReducedMotion } from 'motion/react'
import { SlidersHorizontal } from 'lucide-react'
import { WorkspaceToggle } from '@/components/left-sidebar/WorkspaceToggle'
import { currentDesktopPlatform } from '@/constants/integrations'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { shiftConversation } from '@/lib/workspace-sidebar-motion'
import { WorkspaceSidebar } from './WorkspaceSidebar'
import { ProjectFolderPanel } from './ProjectFolderPanel'
import type { ChatResources } from '@/lib/chat-results'
import { ChatResultsPanel } from './ChatResultsPanel'
import { AgentWorkspaceFiles } from './AgentWorkspaceFiles'
import {
  AgentWorkspacePreview,
  DockedAgentWorkspacePreview,
} from './AgentWorkspacePreview'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ArtifactPanel } from './ArtifactPanel'
import { WorkspaceSettingsProvider } from './chatInput/AssistantSettingsButton'
import { RunSettingsPanel } from './RunSettingsPanel'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useLeftPanel } from '@/hooks/useLeftPanel'
import { useDesktopScreen } from '@/hooks/useMediaQuery'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useArtifactStore } from '@/stores/artifact-store'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useHeaderOverlay } from '@/stores/header-overlay-store'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import {
  isPlatformAndroid,
  isPlatformIOS,
  isPlatformTauri,
} from '@/lib/platform/utils'
import { useAgentMode, type AgentWorkspace } from '@/hooks/useAgentMode'
import { projectBrowserKey } from '@/lib/pi/navigation'

type AgentWorkspaceLayoutProps = {
  children: ReactNode
  threadId: string
  workspace: AgentWorkspace
  projectId?: string
  onAddExternal?: () => void
  refreshKey: number
  isGenerating?: boolean
  workspacePicker?: ReactNode
  piAgent?: boolean
  resources?: ChatResources
  filesEnabled?: boolean
}

// The 3-panel workspace layout is now universal — every thread runs on the
// agent engine; only small screens fall back to a plain main.
function shouldUseAgentWorkspaceLayout(isDesktop: boolean): boolean {
  return isDesktop
}

// A desktop window narrower than the workspace layout — a chat opened in a
// new window starts at 1000px — still offers run settings, over the chat
// (F-03). Phones keep the plain layout they had.
function offersRunSettingsWhenNarrow(): boolean {
  return !isPlatformIOS() && !isPlatformAndroid()
}

function ResizeHandle({
  hidden = false,
  onDragging,
}: {
  hidden?: boolean
  onDragging?: (dragging: boolean) => void
}) {
  return (
    <PanelResizeHandle
      onDragging={onDragging}
      className={`group relative z-20 -mx-2 w-4 cursor-ew-resize border-0 bg-transparent p-0 outline-none transition-all ease-linear ${hidden ? 'invisible pointer-events-none' : ''}`}
    />
  )
}

const CORNER_BUTTON_CLASS =
  'flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none ring-ring transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2'

function previewSizeFor(visible: boolean, sidebarSize: number) {
  return visible ? ((100 - sidebarSize) * 42) / 100 : 0
}

function closePreview() {
  useWorkspacePreviewStore.getState().reset()
  useArtifactStore.getState().close()
}

function cssLengthToPixels(value: string): number | undefined {
  const match = value.trim().match(/^([\d.]+)(px|rem)$/)
  if (!match) return undefined

  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return undefined
  if (match[2] === 'px') return amount

  const rootFontSize = Number.parseFloat(
    window.getComputedStyle(document.documentElement).fontSize
  )
  return amount * (Number.isFinite(rootFontSize) ? rootFontSize : 16)
}

export function AgentWorkspaceLayout({
  children,
  threadId,
  projectId,
  workspace,
  onAddExternal,
  refreshKey,
  isGenerating = false,
  resources,
  filesEnabled = true,
  workspacePicker,
  piAgent = false,
}: AgentWorkspaceLayoutProps) {
  const { t } = useTranslation()
  const isDesktop = useDesktopScreen()
  const hasPreview = useWorkspacePreviewStore(
    (state) => state.threadId === threadId && state.tabs.length > 0
  )
  const activeTab = useWorkspacePreviewStore((state) =>
    state.threadId === threadId
      ? state.tabs.find((tab) => tab.id === state.activeTabId)
      : undefined
  )
  const artifactOpen = useArtifactStore((state) => state.isOpen)
  const artifactTitle = useArtifactStore((state) => state.title)
  const localPanel = useWorkspacePreviewStore((state) =>
    state.threadId === threadId ? state.panel : null
  )
  const setLocalPanel = useWorkspacePreviewStore((state) => state.setPanel)
  const selectedResultId = useWorkspacePreviewStore(
    (state) => state.selectedResultId
  )
  const resultsTrigger = useRef<HTMLButtonElement>(null)
  const resultsAvailable = Boolean(
    resources && (resources.results.length || resources.inputs.length)
  )
  const previousResults = useRef<string | null>(null)
  useEffect(() => {
    if (
      !resultsAvailable &&
      previousResults.current === threadId &&
      localPanel === 'results'
    )
      setLocalPanel(null)
    previousResults.current = resultsAvailable ? threadId : null
  }, [threadId, localPanel, resultsAvailable, setLocalPanel])
  const secureProject = useSecureEnvironments((state) =>
    Boolean(projectId && state.environments[projectId])
  )
  const browserProject =
    projectId &&
    !piAgent &&
    filesEnabled &&
    !secureProject &&
    currentDesktopPlatform() &&
    isPlatformTauri()
      ? projectId
      : undefined
  const filesAvailable = Boolean(
    browserProject || (filesEnabled && piAgent && onAddExternal)
  )
  const settingsOpen = useRunSettingsPanel((state) => state.isOpen)
  const openSettings = useRunSettingsPanel((state) => state.open)
  const closeSettings = useRunSettingsPanel((state) => state.close)
  const panelGroupRef = useRef<ImperativePanelGroupHandle>(null)
  const workspaceRef = useRef<HTMLElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const appReducedMotion = useInterfaceSettings((state) => state.reduceMotion)
  const reducedMotion = useReducedMotion() || appReducedMotion
  const sidebarWidth = useRef(useLeftPanel.getState().width)
  const previousThreadId = useRef<string | undefined>(undefined)
  const externalRootCountRef = useRef(0)

  useEffect(() => {
    if (!isDesktop) {
      useWorkspacePreviewStore.getState().removeArtifact()
      return
    }
    if (artifactOpen) {
      useWorkspacePreviewStore.getState().openArtifact(artifactTitle)
    } else {
      useWorkspacePreviewStore.getState().removeArtifact()
    }
  }, [artifactOpen, artifactTitle, isDesktop])

  const projectRoot = useAgentMode((state) =>
    browserProject
      ? state.workspaces[projectBrowserKey(browserProject)]?.primaryRoot
      : undefined
  )
  // Check saved file references against the current folders before painting.
  useLayoutEffect(() => {
    const roots = browserProject
      ? [projectRoot]
      : [workspace.primaryRoot, ...workspace.externalRoots]
    useWorkspacePreviewStore
      .getState()
      .enter(threadId, filesAvailable ? roots : [])
  }, [
    threadId,
    browserProject,
    projectRoot,
    filesAvailable,
    workspace.primaryRoot,
    workspace.externalRoots,
  ])

  useLayoutEffect(
    () => () => {
      useWorkspacePreviewStore.getState().leave(threadId)
      useArtifactStore.getState().close()
    },
    [threadId]
  )

  // An explicitly attached folder opens Files, including in an existing task.
  useEffect(() => {
    const externalCount = workspace.externalRoots.length
    if (previousThreadId.current !== threadId) {
      previousThreadId.current = threadId
      externalRootCountRef.current = externalCount
      return
    }
    if (externalCount > externalRootCountRef.current) {
      externalRootCountRef.current = externalCount
      closeSettings()
      setLocalPanel('files')
      return
    }
    externalRootCountRef.current = externalCount
  }, [threadId, workspace.externalRoots, closeSettings, setLocalPanel])

  // The thread's files and results share the right column with run settings.
  const filesVisible = filesAvailable && localPanel === 'files'
  const rightPanel = filesVisible
    ? 'files'
    : resultsAvailable && localPanel === 'results'
      ? 'results'
      : settingsOpen
        ? 'settings'
        : null
  const showPanel = (panel: 'files' | 'results') => {
    closeSettings()
    setLocalPanel(panel)
  }
  const showSettings = () => {
    setLocalPanel(null)
    openSettings()
  }
  const collapseRightPanel = () => {
    if (rightPanel === 'results') {
      requestAnimationFrame(() => resultsTrigger.current?.focus())
    }
    setLocalPanel(null)
    if (settingsOpen) closeSettings()
  }
  const rightPanelMinSize = rightPanel === 'files' ? 16 : 20
  const snapRightPanelClosed = (dragging: boolean) => {
    if (dragging || rightPanel === null) return
    const size = panelGroupRef.current?.getLayout()[2]
    if (size !== undefined && size <= rightPanelMinSize + 0.5) {
      collapseRightPanel()
    }
  }

  // The preview header hosts the shortcuts while it is docked.
  const docked = shouldUseAgentWorkspaceLayout(isDesktop)
  // Keep the header shortcut available while a question replaces the composer.
  const [settingsTrigger, setSettingsTrigger] =
    useState<HTMLButtonElement | null>(null)
  const content = (
    <WorkspaceSettingsProvider
      value={
        docked || offersRunSettingsWhenNarrow()
          ? {
              threadId,
              isGenerating,
              closeSidebar: closeSettings,
              register: setSettingsTrigger,
            }
          : null
      }
    >
      {children}
    </WorkspaceSettingsProvider>
  )
  const settingsPanel = (
    <RunSettingsPanel
      onClose={() => {
        closeSettings()
        settingsTrigger?.focus()
      }}
      isGenerating={isGenerating}
    />
  )
  const showWorkspaceControls = docked || offersRunSettingsWhenNarrow()
  const workspaceToggleHost = useHeaderOverlay(
    (state) => state.workspaceToggleHost
  )
  const resultsVisible = rightPanel === 'results'
  const resultsInToolbar =
    resultsAvailable && showWorkspaceControls && !!workspaceToggleHost
  const resultsInCorner = resultsAvailable && !resultsInToolbar
  const resultsPanel = resources && (
    <ChatResultsPanel
      key={threadId}
      resources={resources}
      toolbarClose={resultsInToolbar && docked}
      selectedId={selectedResultId}
      onSelect={useWorkspacePreviewStore.getState().selectResult}
      onClose={collapseRightPanel}
    />
  )
  const showFilesToggle = showWorkspaceControls && filesAvailable
  const filesInCorner = showFilesToggle && !workspaceToggleHost
  const showCornerButtons =
    rightPanel === null &&
    (docked ? !hasPreview : showWorkspaceControls || resultsAvailable)
  const cornerButtonCount = showCornerButtons
    ? Number(resultsInCorner) +
      Number(filesInCorner) +
      Number(showWorkspaceControls && !settingsTrigger)
    : 0
  const setRightOverlayButtons = useHeaderOverlay(
    (state) => state.setRightOverlayButtons
  )
  useEffect(() => {
    setRightOverlayButtons(cornerButtonCount)
    return () => setRightOverlayButtons(0)
  }, [cornerButtonCount, setRightOverlayButtons])
  const initialSidebarSize = rightPanel === 'results' ? 32 : rightPanel ? 24 : 0
  const initialPreviewSize = previewSizeFor(hasPreview, initialSidebarSize)
  const initialChatSize = 100 - initialPreviewSize - initialSidebarSize

  useLayoutEffect(() => {
    if (!isDesktop) return

    const previousLayout = panelGroupRef.current?.getLayout()
    const workspaceWidth = workspaceRef.current?.getBoundingClientRect().width
    const sidebarWidthPx = cssLengthToPixels(sidebarWidth.current)
    const matchingSidebarSize =
      workspaceWidth && sidebarWidthPx
        ? (sidebarWidthPx / workspaceWidth) * 100
        : 24
    // Give assistant labels and sliders room even with a collapsed left sidebar.
    const settingsSize = workspaceWidth ? (320 / workspaceWidth) * 100 : 24
    const sidebarSize =
      rightPanel === 'files'
        ? Math.min(40, Math.max(8, matchingSidebarSize))
        : rightPanel === 'settings'
          ? Math.min(40, Math.max(20, settingsSize))
          : rightPanel === 'results'
            ? 32
            : 0
    const previewSize = previewSizeFor(hasPreview, sidebarSize)
    const chatSize = 100 - previewSize - sidebarSize
    if (
      !reducedMotion &&
      !hasPreview &&
      previousLayout?.[1] === 0 &&
      workspaceWidth &&
      chatRef.current &&
      previousLayout[0] !== chatSize
    ) {
      shiftConversation(
        chatRef.current,
        ((previousLayout[0] - chatSize) * workspaceWidth) / 200
      )
    }
    panelGroupRef.current?.setLayout([chatSize, previewSize, sidebarSize])
  }, [rightPanel, hasPreview, isDesktop, reducedMotion])

  const filesAction = t(
    filesVisible
      ? 'chat:agentWorkspace.closeFiles'
      : 'chat:agentWorkspace.openFiles'
  )
  const filesToggle = (
    <WorkspaceToggle
      label={filesAction}
      expanded={filesVisible}
      onClick={filesVisible ? collapseRightPanel : () => showPanel('files')}
    />
  )
  const resultsToggle = (
    <WorkspaceToggle
      ref={resultsTrigger}
      label={t(resultsVisible ? 'chat:results.close' : 'chat:results.open')}
      expanded={resultsVisible}
      separateResults={showFilesToggle}
      onClick={resultsVisible ? collapseRightPanel : () => showPanel('results')}
    />
  )
  // Keep the toggles mounted while the workspace changes width.
  const toolbarToggle =
    workspaceToggleHost && showWorkspaceControls && rightPanel !== 'settings'
      ? createPortal(
          <>
            {resultsInToolbar && resultsToggle}
            {showFilesToggle && filesToggle}
          </>,
          workspaceToggleHost
        )
      : null
  const cornerButtons = (resultsInCorner ||
    filesInCorner ||
    (showWorkspaceControls && !settingsTrigger)) && (
    <div
      className={
        docked && hasPreview
          ? 'flex shrink-0 items-center'
          : 'absolute top-[calc((var(--page-header-height)-2rem)/2)] right-3 z-30 flex items-center gap-2'
      }
    >
      {resultsInCorner && resultsToggle}
      {showWorkspaceControls && !settingsTrigger && (
        <button
          type="button"
          className={CORNER_BUTTON_CLASS}
          aria-label={t('chat:runSettings.open')}
          title={t('chat:runSettings.open')}
          onClick={showSettings}
        >
          <SlidersHorizontal className="size-4" />
        </button>
      )}
      {filesInCorner && filesToggle}
    </div>
  )
  const closeFilesInPanel = workspaceToggleHost ? undefined : collapseRightPanel
  const filesPanel = browserProject ? (
    <ProjectFolderPanel
      key={browserProject}
      projectId={browserProject}
      onClose={closeFilesInPanel}
    />
  ) : (
    onAddExternal && (
      <AgentWorkspaceFiles
        key={threadId}
        threadId={threadId}
        workspace={workspace}
        refreshKey={refreshKey}
        isGenerating={Boolean(isGenerating)}
        onClose={closeFilesInPanel}
        onAddExternal={onAddExternal}
        workspacePicker={workspacePicker}
      />
    )
  )

  if (!docked) {
    return (
      <main className="workspace-layout relative flex h-full w-full min-w-0 overflow-hidden">
        {toolbarToggle}
        {content}
        <ArtifactPanel />
        {activeTab && activeTab.kind !== 'artifact' && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) useWorkspacePreviewStore.getState().reset()
            }}
          >
            <DialogContent
              showCloseButton={false}
              className="flex h-[85dvh] w-[calc(100%-24px)] flex-col overflow-hidden border-0 p-0 sm:max-w-2xl lg:max-w-2xl"
            >
              <DialogTitle className="sr-only">{activeTab.name}</DialogTitle>
              <AgentWorkspacePreview
                modal
                isGenerating={isGenerating}
                onClose={useWorkspacePreviewStore.getState().reset}
              />
            </DialogContent>
          </Dialog>
        )}
        {showCornerButtons && cornerButtons}
        {rightPanel === 'results' ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) collapseRightPanel()
            }}
          >
            <DialogContent
              showCloseButton={false}
              className="flex h-[85dvh] flex-col gap-0 overflow-hidden border-0 p-0 sm:max-w-lg"
            >
              <DialogTitle className="sr-only">
                {t('chat:results.title')}
              </DialogTitle>
              {resultsPanel}
            </DialogContent>
          </Dialog>
        ) : (
          showWorkspaceControls &&
          rightPanel && (
            <div className="absolute inset-y-0 right-0 z-40 w-full max-w-sm bg-(--home-canvas) pl-2">
              {filesVisible ? filesPanel : settingsPanel}
            </div>
          )
        )}
      </main>
    )
  }

  return (
    <main
      ref={workspaceRef}
      className="workspace-layout relative flex h-full w-full min-w-0 overflow-hidden"
    >
      {toolbarToggle}
      {showCornerButtons && cornerButtons}
      <PanelGroup
        ref={panelGroupRef}
        direction="horizontal"
        className="h-full w-full"
      >
        <Panel
          id="agent-chat"
          order={1}
          defaultSize={initialChatSize}
          minSize={32}
          className="min-w-0 overflow-visible!"
        >
          <div ref={chatRef} className="flex h-full min-w-0">
            {content}
          </div>
        </Panel>
        <ResizeHandle hidden={!hasPreview} />
        <Panel
          id="agent-preview"
          order={2}
          defaultSize={initialPreviewSize}
          minSize={24}
          collapsedSize={0}
          collapsible
          onCollapse={hasPreview ? closePreview : undefined}
          className="workspace-preview-panel"
        >
          <AnimatePresence key={threadId} initial={false}>
            {hasPreview && (
              <DockedAgentWorkspacePreview
                key="agent-preview"
                isGenerating={isGenerating}
                onClose={closePreview}
                tools={rightPanel === null ? cornerButtons : null}
              />
            )}
          </AnimatePresence>
        </Panel>
        <ResizeHandle
          hidden={rightPanel === null}
          onDragging={snapRightPanelClosed}
        />
        <Panel
          id="agent-sidebar"
          order={3}
          defaultSize={initialSidebarSize}
          minSize={rightPanel === null ? 0 : rightPanelMinSize}
          maxSize={40}
          collapsedSize={0}
          collapsible
          onCollapse={rightPanel ? collapseRightPanel : undefined}
          className="relative z-10 min-w-0 overflow-visible!"
        >
          <AnimatePresence key={threadId} initial={false}>
            {rightPanel && (
              <WorkspaceSidebar reduced={reducedMotion}>
                {rightPanel === 'files'
                  ? filesPanel
                  : rightPanel === 'results'
                    ? resultsPanel
                    : settingsPanel}
              </WorkspaceSidebar>
            )}
          </AnimatePresence>
        </Panel>
      </PanelGroup>
    </main>
  )
}
