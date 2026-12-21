import {
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  type ReactNode,
} from 'react'
import {
  IconListCheck,
  IconCode,
  IconFile,
  IconFileOff,
  IconX,
} from '@tabler/icons-react'
import { motion, useIsPresent, useReducedMotion } from 'motion/react'
import { useArtifactStore } from '@/stores/artifact-store'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  useWorkspacePreviewStore,
  type WorkspaceFilePreviewTab,
  type WorkspacePlanPreviewTab,
} from '@/stores/workspace-preview-store'
import {
  classifyAttachmentPreview,
  attachmentPreviewExtension,
} from '@/lib/attachment-preview'
import {
  AttachmentPreviewBody,
  AttachmentPreviewActions,
} from './AttachmentPreviewDialog'
import { Tabs } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { HtmlArtifact } from './HtmlArtifact'

type AgentWorkspacePreviewProps = {
  isGenerating?: boolean
  onClose?: () => void
  tools?: ReactNode
  modal?: boolean
}

const workspacePreviewMotion = {
  open: 340,
  close: 280,
  ease: [0.2, 0.72, 0.24, 1] as const,
}

export function DockedAgentWorkspacePreview(props: AgentWorkspacePreviewProps) {
  const reducedMotion = useReducedMotion()
  const stage = useRef<HTMLDivElement>(null)
  const present = useIsPresent()

  useLayoutEffect(() => {
    const element = stage.current
    const panel = element?.parentElement
    if (!element || !panel) return

    // The parent gives up its reserved width immediately on close. Keep the
    // outgoing viewer at its last real size, anchored to the same right edge.
    const rememberWidth = () => {
      const width = panel.getBoundingClientRect().width
      if (width > 0)
        element.style.setProperty(
          '--workspace-preview-exit-width',
          `${width}px`
        )
    }
    rememberWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(rememberWidth)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])

  const visible = { clipPath: 'inset(0 0 0 0%)', opacity: 1 }
  const hidden = { clipPath: 'inset(0 0 0 100%)', opacity: 1 }
  return (
    <motion.div
      ref={stage}
      className="workspace-preview-slot"
      data-exiting={!present || undefined}
      inert={!present}
      initial={reducedMotion ? false : hidden}
      animate={visible}
      exit={reducedMotion ? visible : hidden}
      transition={{
        duration: reducedMotion
          ? 0
          : (present
              ? workspacePreviewMotion.open
              : workspacePreviewMotion.close) / 1000,
        ease: [...workspacePreviewMotion.ease],
      }}
    >
      <span className="workspace-preview-shadow" aria-hidden="true" />
      <AgentWorkspacePreview {...props} />
    </motion.div>
  )
}

function fileSource(tab: WorkspaceFilePreviewTab) {
  return {
    name: tab.name,
    fileType: attachmentPreviewExtension(tab.name),
    workspace: {
      rootId: tab.rootId,
      rootPath: tab.rootPath,
      relativePath: tab.relativePath,
    },
  }
}

function WorkspacePlanPreview({ tab }: { tab: WorkspacePlanPreviewTab }) {
  const source = useMemo(
    () => ({ name: tab.name, fileType: 'md', inlineContent: tab.markdown }),
    [tab]
  )
  return <AttachmentPreviewBody docked source={source} kind="markdown" />
}

export function AgentWorkspacePreview({
  isGenerating = false,
  onClose,
  tools,
  modal,
}: AgentWorkspacePreviewProps) {
  const { t } = useTranslation('chat')
  const liveTabs = useWorkspacePreviewStore((state) => state.tabs)
  const liveActiveTabId = useWorkspacePreviewStore((state) => state.activeTabId)
  const selectTab = useWorkspacePreviewStore((state) => state.selectTab)
  const closeTab = useWorkspacePreviewStore((state) => state.closeTab)
  const liveArtifactCode = useArtifactStore((state) => state.code)
  const liveArtifactStreaming = useArtifactStore((state) => state.streaming)
  const present = useIsPresent()
  const appearance = {
    tabs: liveTabs,
    activeTabId: liveActiveTabId,
    artifactCode: liveArtifactCode,
    artifactStreaming: liveArtifactStreaming,
  }
  const lastAppearance = useRef(appearance)
  useLayoutEffect(() => {
    if (!liveTabs.length) return
    lastAppearance.current = {
      tabs: liveTabs,
      activeTabId: liveActiveTabId,
      artifactCode: liveArtifactCode,
      artifactStreaming: liveArtifactStreaming,
    }
  }, [liveTabs, liveActiveTabId, liveArtifactCode, liveArtifactStreaming])
  const { tabs, activeTabId, artifactCode, artifactStreaming } = present
    ? appearance
    : lastAppearance.current
  const activeTab = tabs.find((tab) => tab.id === activeTabId)
  const tabList = useRef<HTMLDivElement>(null)
  const activeTrigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const source = useMemo(
    () => (activeTab?.kind === 'file' ? fileSource(activeTab) : null),
    [activeTab]
  )
  const waiting = isGenerating && activeTab?.kind !== 'plan'
  const value = encodeURIComponent(activeTabId ?? '')

  useEffect(() => {
    if (!present) return
    if (restoreFocus.current) {
      restoreFocus.current = false
      activeTrigger.current?.focus({ preventScroll: true })
    }
    const item = activeTrigger.current?.parentElement
    const list = tabList.current
    if (!item || !list) return
    const reveal = () =>
      item.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    reveal()
    // Resizing the panel can hide the selection without changing its ID.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeTabId, present])

  const close = (id: string) => {
    closeTab(id)
    if (id === 'artifact') useArtifactStore.getState().close()
  }

  return (
    <Tabs.Root
      className="workspace-preview"
      value={value}
      onValueChange={(next) => selectTab(decodeURIComponent(next))}
      role="region"
      aria-label={t('common:preview')}
    >
      <div className="workspace-preview-header">
        <Tabs.List
          ref={tabList}
          className="workspace-preview-tabs"
          aria-label={t('common:preview')}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTabId
            const path = tab.kind === 'file' ? tab.relativePath : tab.name
            return (
              <div
                key={tab.id}
                className="workspace-preview-tab"
                data-active={active || undefined}
              >
                <Tabs.Trigger
                  ref={active ? activeTrigger : undefined}
                  value={encodeURIComponent(tab.id)}
                  title={path}
                  className="workspace-preview-tab-trigger"
                  onKeyDown={(event) => {
                    if (event.key !== 'Delete') return
                    event.preventDefault()
                    restoreFocus.current = active
                    close(tab.id)
                  }}
                >
                  {tab.kind === 'artifact' ? (
                    <IconCode className="size-3.5 shrink-0" aria-hidden />
                  ) : tab.kind === 'plan' ? (
                    <IconListCheck className="size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <IconFile className="size-3.5 shrink-0" aria-hidden />
                  )}
                  <span className="truncate">{tab.name}</span>
                </Tabs.Trigger>
                <button
                  type="button"
                  className="workspace-preview-tab-close"
                  tabIndex={active ? 0 : -1}
                  aria-label={
                    tab.kind === 'plan'
                      ? t('pi.returnPlan')
                      : t('tabs.close', { title: tab.name })
                  }
                  onClick={() => {
                    restoreFocus.current = active
                    close(tab.id)
                  }}
                >
                  <IconX className="size-3.5" aria-hidden />
                </button>
              </div>
            )
          })}
        </Tabs.List>
        {modal && source && !waiting && (
          <AttachmentPreviewActions compact source={source} />
        )}
        {tools}
        {onClose && tabs.length > 1 && (
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
            aria-label={t('tabs.closePane')}
            title={t('tabs.closePane')}
          >
            <IconX className="size-4" aria-hidden />
          </Button>
        )}
      </div>

      <Tabs.Content
        key={activeTabId}
        className="workspace-preview-body"
        value={value}
      >
        {waiting ? (
          <div
            role="status"
            className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground"
          >
            <IconFileOff className="size-8" aria-hidden />
            {t('workspacePreview.generating')}
          </div>
        ) : source ? (
          <AttachmentPreviewBody
            docked
            source={source}
            kind={classifyAttachmentPreview(source.name)}
          />
        ) : activeTab?.kind === 'plan' ? (
          <WorkspacePlanPreview tab={activeTab} />
        ) : activeTab?.kind === 'artifact' ? (
          <HtmlArtifact
            code={artifactCode}
            streaming={artifactStreaming}
            fill
          />
        ) : null}
      </Tabs.Content>
    </Tabs.Root>
  )
}
