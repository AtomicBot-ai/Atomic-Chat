import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import { AnimatePresence, motion } from 'motion/react'
import { PanelRight, SlidersHorizontal } from 'lucide-react'
import { currentDesktopPlatform } from '@/constants/integrations'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { ProjectFolderPanel } from './ProjectFolderPanel'
import { RoundedMultiplePages } from '@/components/icons/composer'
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
import type { AgentWorkspace } from '@/hooks/useAgentMode'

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

const RIGHT_PANEL_TRANSITION = {
  duration: 0.18,
  ease: [0.23, 1, 0.32, 1] as [number, number, number, number],
}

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
  const tabs = useWorkspacePreviewStore((state) => state.tabs)
  const activeTab = useWorkspacePreviewStore((state) =>
    state.tabs.find((tab) => tab.id === state.activeTabId)
  )
  const artifactOpen = useArtifactStore((state) => state.isOpen)
  const artifactTitle = useArtifactStore((state) => state.title)
  const [localPanel, setLocalPanel] = useState<'files' | 'results' | null>(null)
  const resultsTrigger = useRef<HTMLButtonElement>(null)
  const resultsAvailable = Boolean(
    resources && (resources.results.length || resources.inputs.length)
  )
  useEffect(() => {
    if (!resultsAvailable && localPanel === 'results') setLocalPanel(null)
  }, [localPanel, resultsAvailable])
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
  const sidebarPanelRef = useRef<ImperativePanelHandle>(null)
  const workspaceRef = useRef<HTMLElement>(null)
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

  useEffect(closePreview, [
    threadId,
    browserProject,
    workspace.primaryRoot?.rootId,
  ])

  // The files sidebar stays closed until it is asked for: a chat opens at full
  // width and keeps it, even once the agent has written files into the
  // workspace. Switching threads drops it back
  // to closed. Attaching an external folder is the exception — that is an
  // explicit "here is my code" gesture, so the panel opens on the folder that
  // was just added, wherever it was added from (the composer's "+" menu, an
  // approval prompt, or the panel's own "+").
  useEffect(() => {
    const externalCount = workspace.externalRoots.length
    if (previousThreadId.current !== threadId) {
      previousThreadId.current = threadId
      externalRootCountRef.current = externalCount
      setLocalPanel(null)
      return
    }
    if (externalCount > externalRootCountRef.current) {
      externalRootCountRef.current = externalCount
      closeSettings()
      setLocalPanel('files')
      return
    }
    externalRootCountRef.current = externalCount
  }, [threadId, workspace.externalRoots, closeSettings])

  useEffect(() => closePreview, [])

  const hasPreview = tabs.length > 0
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
  const resultsPanel = resources && (
    <ChatResultsPanel
      key={threadId}
      resources={resources}
      onClose={collapseRightPanel}
    />
  )
  const showCornerButtons =
    rightPanel === null &&
    (docked ? !hasPreview : showWorkspaceControls || resultsAvailable)
  const cornerButtonCount = showCornerButtons
    ? Number(resultsAvailable) +
      (showWorkspaceControls
        ? Number(filesAvailable) + Number(!settingsTrigger)
        : 0)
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

    if (rightPanel === null) {
      sidebarPanelRef.current?.collapse()
    }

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
    panelGroupRef.current?.setLayout([
      100 - previewSize - sidebarSize,
      previewSize,
      sidebarSize,
    ])
  }, [rightPanel, hasPreview, isDesktop])

  const cornerButtons = (resultsAvailable ||
    (showWorkspaceControls && (filesAvailable || !settingsTrigger))) && (
    <div
      className={
        docked && hasPreview
          ? 'flex shrink-0 items-center'
          : 'absolute top-[calc((var(--page-header-height)-2rem)/2)] right-3 z-30 flex items-center gap-2'
      }
    >
      {resultsAvailable && (
        <button
          ref={resultsTrigger}
          type="button"
          className={CORNER_BUTTON_CLASS}
          aria-label={t('chat:results.open')}
          title={t('chat:results.open')}
          onClick={() => showPanel('results')}
        >
          <RoundedMultiplePages className="size-4" />
        </button>
      )}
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
      {showWorkspaceControls && filesAvailable && (
        <button
          type="button"
          className={CORNER_BUTTON_CLASS}
          aria-label={t('chat:agentWorkspace.openFiles')}
          title={t('chat:agentWorkspace.openFiles')}
          onClick={() => showPanel('files')}
        >
          <PanelRight className="size-4" />
        </button>
      )}
    </div>
  )
  const filesPanel = browserProject ? (
    <ProjectFolderPanel
      key={browserProject}
      projectId={browserProject}
      onClose={() => setLocalPanel(null)}
    />
  ) : (
    onAddExternal && (
      <AgentWorkspaceFiles
        threadId={threadId}
        workspace={workspace}
        refreshKey={refreshKey}
        isGenerating={Boolean(isGenerating)}
        onClose={() => setLocalPanel(null)}
        onAddExternal={onAddExternal}
        workspacePicker={workspacePicker}
      />
    )
  )

  if (!docked) {
    return (
      <main className="relative flex h-full w-full min-w-0 overflow-hidden">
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
            <div className="absolute inset-y-0 right-0 z-40 w-full max-w-sm bg-neutral-50 pl-2 dark:bg-background">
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
      className="relative flex h-full w-full min-w-0 overflow-hidden"
    >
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
          className="min-w-0"
        >
          <div className="flex h-full min-w-0">{content}</div>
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
          <AnimatePresence initial={false}>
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
          ref={sidebarPanelRef}
          id="agent-sidebar"
          order={3}
          defaultSize={initialSidebarSize}
          minSize={rightPanel === null ? 0 : rightPanelMinSize}
          maxSize={40}
          collapsedSize={0}
          collapsible
          onCollapse={collapseRightPanel}
          className="min-w-0 overflow-hidden"
        >
          <AnimatePresence initial={false}>
            {rightPanel && (
              <motion.div
                key={rightPanel}
                className="h-full"
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={RIGHT_PANEL_TRANSITION}
              >
                {rightPanel === 'files'
                  ? filesPanel
                  : rightPanel === 'results'
                    ? resultsPanel
                    : settingsPanel}
              </motion.div>
            )}
          </AnimatePresence>
        </Panel>
      </PanelGroup>
    </main>
  )
}
