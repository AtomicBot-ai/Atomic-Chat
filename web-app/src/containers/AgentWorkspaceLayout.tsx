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
import { Files, SlidersHorizontal } from '@/components/icons/lucide'
import { WorkspaceToggle } from '@/components/left-sidebar/WorkspaceToggle'
import { currentDesktopPlatform } from '@/constants/integrations'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { shiftWorkspaceColumn } from '@/lib/workspace-sidebar-motion'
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
  recovery?: ReactNode
  piAgent?: boolean
  startView?: boolean
  resources?: ChatResources
  filesEnabled?: boolean
  threadView?: boolean
}

function useWorkspaceWidth(
  ref: React.RefObject<HTMLElement | null>,
  enabled: boolean
) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!enabled || !element) return
    const measure = () => setWidth(element.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, ref])
  return width
}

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

function hidePreview() {
  useWorkspacePreviewStore.getState().setPreviewVisible(false)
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
  threadView = false,
  workspacePicker,
  recovery,
  piAgent = false,
  startView = false,
}: AgentWorkspaceLayoutProps) {
  const { t } = useTranslation()
  const isDesktop = useDesktopScreen()
  const preview = useWorkspacePreviewStore((state) => state.preview)
  const hasTabs = useWorkspacePreviewStore(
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
  const filesTrigger = useRef<HTMLButtonElement>(null)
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
    browserProject || (filesEnabled && piAgent && !startView && onAddExternal)
  )
  const settingsOpen = useRunSettingsPanel((state) => state.isOpen)
  const openSettings = useRunSettingsPanel((state) => state.open)
  const closeSettings = useRunSettingsPanel((state) => state.close)
  const panelGroupRef = useRef<ImperativePanelGroupHandle>(null)
  const workspaceRef = useRef<HTMLElement>(null)
  const docked =
    isDesktop ||
    ((threadView || filesAvailable) && offersRunSettingsWhenNarrow())
  const width = useWorkspaceWidth(workspaceRef, docked)
  const shared = width > 0 && width <= 990
  const full = shared && width <= 620
  const chatRef = useRef<HTMLDivElement>(null)
  const appReducedMotion = useInterfaceSettings((state) => state.reduceMotion)
  const reducedMotion = useReducedMotion() || appReducedMotion
  const previousThreadId = useRef<string | undefined>(undefined)
  const externalRootCountRef = useRef(0)

  useEffect(() => {
    if (!docked) {
      useWorkspacePreviewStore.getState().removeArtifact()
      return
    }
    if (artifactOpen) {
      useWorkspacePreviewStore.getState().openArtifact(artifactTitle)
    } else {
      useWorkspacePreviewStore.getState().removeArtifact()
    }
  }, [artifactOpen, artifactTitle, docked])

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

  // The draft uses the composer's folder picker. Files belongs to the task.
  useLayoutEffect(() => {
    if (!startView || !piAgent) return
    const store = useWorkspacePreviewStore.getState()
    store.setPanel(null)
    store.setPreviewVisible(false)
  }, [threadId, startView, piAgent])

  useLayoutEffect(
    () => () => {
      useWorkspacePreviewStore.getState().leave(threadId)
      useArtifactStore.getState().close()
    },
    [threadId]
  )

  // Attaching a folder opens Files only when the workspace offers it.
  useEffect(() => {
    const externalCount = workspace.externalRoots.length
    if (previousThreadId.current !== threadId) {
      previousThreadId.current = threadId
      externalRootCountRef.current = externalCount
      return
    }
    if (filesAvailable && externalCount > externalRootCountRef.current) {
      externalRootCountRef.current = externalCount
      closeSettings()
      setLocalPanel('files', !shared)
      return
    }
    externalRootCountRef.current = externalCount
  }, [
    threadId,
    workspace.externalRoots,
    filesAvailable,
    closeSettings,
    setLocalPanel,
    shared,
  ])

  // The thread's files and results share the right column with run settings.
  const panel =
    filesAvailable && localPanel === 'files'
      ? 'files'
      : resultsAvailable && localPanel === 'results'
        ? 'results'
        : settingsOpen
          ? 'settings'
          : null
  // Keep the underlying panel choice when a file temporarily takes its column.
  const hasPreview =
    hasTabs &&
    preview !== 'hidden' &&
    !(shared && panel && (preview === 'behind' || panel === 'settings'))
  const rightPanel = shared && hasPreview ? null : panel
  const filesVisible = rightPanel === 'files'
  const overlay =
    full && (hasPreview || filesVisible || (threadView && !!rightPanel))
  useLayoutEffect(() => {
    if (preview === 'behind' && !shared && width > 0) {
      useWorkspacePreviewStore.getState().setPreviewVisible(true)
    }
  }, [preview, shared, width])

  useLayoutEffect(() => {
    if (overlay && hasPreview) {
      workspaceRef.current
        ?.querySelector<HTMLElement>(
          '.workspace-full-panel [role="tab"][aria-selected="true"]'
        )
        ?.focus({ preventScroll: true })
    }
  }, [overlay, hasPreview])
  useLayoutEffect(() => {
    if (filesVisible) {
      workspaceRef.current
        ?.querySelector<HTMLElement>('[data-close-files]')
        ?.focus({ preventScroll: true })
    }
  }, [filesVisible])
  const showPanel = (panel: 'files' | 'results') => {
    closeSettings()
    setLocalPanel(panel, !shared)
  }
  const showSettings = () => {
    setLocalPanel(null)
    openSettings()
  }
  const collapseRightPanel = () => {
    if (rightPanel === 'results' || rightPanel === 'files') {
      const trigger = rightPanel === 'files' ? filesTrigger : resultsTrigger
      requestAnimationFrame(() =>
        trigger.current?.focus({ preventScroll: true })
      )
    }
    setLocalPanel(null)
    if (settingsOpen) closeSettings()
  }
  const percent = (pixels: number) => (pixels / width) * 100
  const rightPanelMaxSize = shared && filesVisible ? 45 : 40
  const rightPanelMinSize = filesVisible
    ? width
      ? Math.min(40, percent(210))
      : 16
    : 20
  const snapRightPanelClosed = (dragging: boolean) => {
    if (dragging || rightPanel === null) return
    const size = panelGroupRef.current?.getLayout()[2]
    if (size !== undefined && size <= rightPanelMinSize + 0.5) {
      collapseRightPanel()
    }
  }

  // The preview header hosts the shortcuts while it is docked.
  // Keep the header shortcut available while a question replaces the composer.
  const [settingsTrigger, setSettingsTrigger] =
    useState<HTMLButtonElement | null>(null)
  const editor = (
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
    resultsAvailable &&
    showWorkspaceControls &&
    !threadView &&
    !!workspaceToggleHost
  const resultsInThread =
    threadView && resultsAvailable && showWorkspaceControls
  const resultsInCorner =
    resultsAvailable && !resultsInToolbar && !resultsInThread
  const resultsPanel = resources && (
    <ChatResultsPanel
      key={threadId}
      resources={resources}
      toolbarClose={(resultsInToolbar || resultsInThread) && docked && !overlay}
      selectedId={selectedResultId}
      onSelect={useWorkspacePreviewStore.getState().selectResult}
      onClose={collapseRightPanel}
    />
  )
  const showFilesToggle = showWorkspaceControls && filesAvailable
  const threadFiles = showFilesToggle && threadView
  const filesInToolbar =
    showFilesToggle && !threadFiles && !!workspaceToggleHost
  const filesInCorner =
    showFilesToggle &&
    (threadFiles ? overlay && hasPreview : !workspaceToggleHost)
  const hasThreadActions = threadFiles || resultsInThread
  const settingsButton = showWorkspaceControls && !settingsTrigger && (
    <button
      type="button"
      className={CORNER_BUTTON_CLASS}
      aria-label={t('chat:runSettings.open')}
      title={t('chat:runSettings.open')}
      onClick={showSettings}
    >
      <SlidersHorizontal className="size-4" />
    </button>
  )
  const settingsInCorner = !hasThreadActions || (overlay && hasPreview)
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
    if (threadView) return
    setRightOverlayButtons(cornerButtonCount)
    return () => setRightOverlayButtons(0)
  }, [threadView, cornerButtonCount, setRightOverlayButtons])
  // The files column uses clamp(210px, 21%, 310px) in the wide layout.
  // In the overlay both resizable panels release their space to the chat.
  const sidebarSize =
    overlay || !rightPanel
      ? 0
      : rightPanel === 'results'
        ? 32
        : !width
          ? 24
          : filesVisible
            ? shared
              ? Math.min(rightPanelMaxSize, percent(280))
              : Math.max(rightPanelMinSize, Math.min(21, percent(310)))
            : Math.min(40, Math.max(20, percent(320)))
  const previewSize =
    overlay || !hasPreview
      ? 0
      : shared
        ? 45
        : width && filesVisible
          ? 42
          : previewSizeFor(hasPreview, sidebarSize)
  const chatSize = 100 - previewSize - sidebarSize

  useLayoutEffect(() => {
    if (!docked) return
    const previousLayout = panelGroupRef.current?.getLayout()
    const workspaceWidth = workspaceRef.current?.getBoundingClientRect().width
    if (
      !reducedMotion &&
      previousLayout &&
      previousLayout[1] === previewSize &&
      workspaceWidth &&
      chatRef.current &&
      previousLayout[0] !== chatSize
    ) {
      const delta = ((previousLayout[0] - chatSize) * workspaceWidth) / 100
      shiftWorkspaceColumn(chatRef.current, delta / 2)
      // A docked preview keeps its width as Files slides in and out.
      // Its left edge travels the full distance, unlike the chat centre.
      if (previewSize > 0) {
        const viewer = workspaceRef.current?.querySelector<HTMLElement>(
          '.workspace-preview-panel'
        )
        if (viewer) shiftWorkspaceColumn(viewer, delta)
      }
    }
    panelGroupRef.current?.setLayout([chatSize, previewSize, sidebarSize])
  }, [chatSize, previewSize, sidebarSize, docked, reducedMotion])

  const filesToggle = (
    <div
      className="workspace-files-trigger"
      inert={filesVisible || rightPanel === 'settings'}
      aria-hidden={filesVisible || rightPanel === 'settings'}
      data-reduced={reducedMotion || undefined}
    >
      <div>
        <button
          ref={filesTrigger}
          type="button"
          className="workspace-files-button"
          aria-label={t('chat:agentWorkspace.openFiles')}
          aria-expanded={filesVisible}
          onClick={() => showPanel('files')}
        >
          <Files size={14} aria-hidden />
          {t('common:projects.files')}
        </button>
      </div>
    </div>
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
  // The tabs and the companion chat stay outside the resizable workspace.
  // Reserve the action row while the Files button fades into the open panel.
  const conversation = threadView ? (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {hasThreadActions && (
        <div className="thread-files flex h-11 shrink-0 items-center justify-end gap-1.5 px-2">
          {!settingsInCorner && !rightPanel && settingsButton}
          {resultsInThread && resultsToggle}
          {threadFiles && !filesInCorner && filesToggle}
        </div>
      )}
      {editor}
    </div>
  ) : (
    editor
  )
  // Only project-level controls belong in the window toolbar.
  const toolbarToggle =
    workspaceToggleHost &&
    (resultsInToolbar || filesInToolbar) &&
    rightPanel !== 'settings'
      ? createPortal(
          <>
            {resultsInToolbar && resultsToggle}
            {filesInToolbar && filesToggle}
          </>,
          workspaceToggleHost
        )
      : null
  const cornerButtons = (resultsInCorner ||
    filesInCorner ||
    (settingsInCorner && settingsButton)) && (
    <div
      className={
        docked && hasPreview
          ? 'flex shrink-0 items-center'
          : 'absolute top-[calc((var(--page-header-height)-2rem)/2)] right-3 z-30 flex items-center gap-2'
      }
    >
      {resultsInCorner && resultsToggle}
      {settingsInCorner && settingsButton}
      {filesInCorner && filesToggle}
    </div>
  )
  const filesPanel = browserProject ? (
    <div className="workspace-file-frame">
      <ProjectFolderPanel
        key={browserProject}
        projectId={browserProject}
        onClose={collapseRightPanel}
      />
    </div>
  ) : (
    onAddExternal && (
      <AgentWorkspaceFiles
        key={threadId}
        threadId={threadId}
        inputs={piAgent ? resources?.inputs : undefined}
        workspace={workspace}
        refreshKey={refreshKey}
        isGenerating={Boolean(isGenerating)}
        onClose={collapseRightPanel}
        onAddExternal={onAddExternal}
        workspacePicker={workspacePicker}
        recovery={recovery}
      />
    )
  )

  if (!docked) {
    return (
      <main className="workspace-layout relative flex h-full w-full min-h-0 min-w-0 overflow-hidden">
        {toolbarToggle}
        {conversation}
        <ArtifactPanel />
        {hasPreview && activeTab && activeTab.kind !== 'artifact' && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) hidePreview()
            }}
          >
            <DialogContent
              showCloseButton={false}
              className="flex h-[85dvh] w-[calc(100%-24px)] flex-col overflow-hidden border-0 p-0 sm:max-w-2xl lg:max-w-2xl"
            >
              <DialogTitle className="sr-only">{activeTab.name}</DialogTitle>
              <AgentWorkspacePreview
                showFileActions
                isGenerating={isGenerating}
                onClose={hidePreview}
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
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.key !== 'Escape') return
        if (overlay && hasPreview) hidePreview()
        else if (
          filesVisible &&
          (overlay ||
            (event.target as Element).closest('.workspace-file-frame'))
        ) {
          collapseRightPanel()
        }
      }}
      className="workspace-layout relative flex h-full w-full min-h-0 min-w-0 overflow-hidden"
    >
      {toolbarToggle}
      {showCornerButtons && cornerButtons}
      <PanelGroup
        ref={panelGroupRef}
        direction="horizontal"
        className="relative h-full w-full"
      >
        <Panel
          id="agent-chat"
          order={1}
          defaultSize={chatSize}
          minSize={32}
          className="min-w-0 overflow-visible!"
        >
          <div ref={chatRef} inert={overlay} className="flex h-full min-w-0">
            {conversation}
          </div>
        </Panel>
        <ResizeHandle hidden={!hasPreview || overlay} />
        <Panel
          id="agent-preview"
          order={2}
          defaultSize={previewSize}
          minSize={24}
          collapsedSize={0}
          collapsible
          onCollapse={hasPreview && !overlay ? hidePreview : undefined}
          className={
            overlay && hasPreview
              ? 'workspace-preview-panel workspace-full-panel'
              : 'workspace-preview-panel'
          }
        >
          <AnimatePresence key={threadId} initial={false}>
            {hasPreview && (
              <DockedAgentWorkspacePreview
                key="agent-preview"
                showFileActions={piAgent}
                isGenerating={isGenerating}
                onClose={hidePreview}
                tools={rightPanel === null ? cornerButtons : null}
              />
            )}
          </AnimatePresence>
        </Panel>
        <ResizeHandle
          hidden={rightPanel === null || overlay}
          onDragging={snapRightPanelClosed}
        />
        <Panel
          id="agent-sidebar"
          order={3}
          defaultSize={sidebarSize}
          minSize={rightPanel === null || overlay ? 0 : rightPanelMinSize}
          maxSize={rightPanelMaxSize}
          collapsedSize={0}
          collapsible
          onCollapse={rightPanel && !overlay ? collapseRightPanel : undefined}
          className={
            overlay && rightPanel
              ? 'workspace-full-panel'
              : 'relative z-10 min-w-0 overflow-visible!'
          }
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
