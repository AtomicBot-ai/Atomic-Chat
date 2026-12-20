import { useMemo } from 'react'
import {
  IconBulb,
  IconCode,
  IconFile,
  IconFileOff,
  IconX,
} from '@tabler/icons-react'
import { AnimatePresence, motion } from 'motion/react'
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
  AttachmentPreviewDialog,
} from './AttachmentPreviewDialog'
import { cn } from '@/lib/utils'
import { WorkspaceEditor } from './WorkspaceEditor'
import { HtmlArtifact } from './HtmlArtifact'

type AgentWorkspacePreviewProps = {
  editable?: boolean
  isGenerating?: boolean
}

export function WorkspaceFilePreview({
  editable,
  tab,
  onClose,
}: {
  editable?: boolean
  tab: WorkspaceFilePreviewTab
  onClose?: () => void
}) {
  const source = useMemo(
    () => ({
      name: tab.name,
      fileType: attachmentPreviewExtension(tab.name),
      workspace: {
        rootId: tab.rootId,
        rootPath: tab.rootPath,
        relativePath: tab.relativePath,
      },
    }),
    [tab]
  )

  if (onClose)
    return <AttachmentPreviewDialog source={source} onClose={onClose} />
  const kind = classifyAttachmentPreview(tab.name)
  const preview = <AttachmentPreviewBody docked source={source} kind={kind} />
  return editable && ['text', 'markdown', 'html'].includes(kind) ? (
    <WorkspaceEditor tab={tab}>{preview}</WorkspaceEditor>
  ) : preview
}

export function WorkspacePlanPreview({
  tab,
  onClose,
}: {
  tab: WorkspacePlanPreviewTab
  onClose?: () => void
}) {
  const source = useMemo(
    () => ({ name: tab.name, fileType: 'md', inlineContent: tab.markdown }),
    [tab]
  )
  return onClose ? (
    <AttachmentPreviewDialog source={source} onClose={onClose} />
  ) : (
    <AttachmentPreviewBody docked source={source} kind="markdown" />
  )
}

export function AgentWorkspacePreview({
  editable = false,
  isGenerating = false,
}: AgentWorkspacePreviewProps) {
  const { t } = useTranslation('chat')
  const tabs = useWorkspacePreviewStore((state) => state.tabs)
  const activeTabId = useWorkspacePreviewStore((state) => state.activeTabId)
  const closeTab = useWorkspacePreviewStore((state) => state.closeTab)
  const artifact = useArtifactStore()
  const activeTab = tabs.find((tab) => tab.id === activeTabId)

  const waitingForFile = isGenerating && activeTab?.kind !== 'plan'

  const close = (id: string) => {
    closeTab(id)
    if (id === 'artifact') artifact.close()
  }

  return (
    <div className="h-full p-2 pl-0">
      <section className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-sidebar-border bg-clip-padding bg-linear-to-b from-sidebar to-background text-sidebar-foreground shadow dark:from-sidebar/70">
        <div className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-sidebar-border bg-muted/20 px-2">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={cn(
                'flex h-7 min-w-28 max-w-56 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors',
                tab.id === activeTabId
                  ? 'bg-background text-foreground shadow-sm ring-1 ring-border/60'
                  : 'hover:bg-background/60 hover:text-foreground'
              )}
              title={tab.kind === 'file' ? tab.relativePath : tab.name}
            >
              {tab.kind === 'plan' ? (
                <IconBulb className="size-3.5 shrink-0" />
              ) : tab.kind === 'file' ? (
                <IconFile className="size-3.5 shrink-0" />
              ) : (
                <IconCode className="size-3.5 shrink-0" />
              )}
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium"
                onClick={() =>
                  useWorkspacePreviewStore.setState({ activeTabId: tab.id })
                }
              >
                {tab.kind === 'file' && tab.draft && tab.draft.original !== tab.draft.text && '* '}
                {tab.name}
              </button>
              <button
                type="button"
                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded opacity-60 hover:bg-accent hover:opacity-100"
                aria-label={
                  tab.kind === 'plan' ? t('pi.returnPlan') : `Close ${tab.name}`
                }
                disabled={tab.kind === 'file' && !!tab.draft && tab.draft.original !== tab.draft.text}
                onClick={() => close(tab.id)}
              >
                <IconX className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          <AnimatePresence mode="wait">
            <motion.div
              key={waitingForFile ? 'generating' : (activeTab?.id ?? 'empty')}
              className="h-full"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
            >
              {waitingForFile ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
                  <IconFileOff className="size-8" />
                  <p className="text-sm">{t('workspacePreview.generating')}</p>
                </div>
              ) : (
                <>
                  {activeTab?.kind === 'file' && (
                    <WorkspaceFilePreview tab={activeTab} editable={editable} />
                  )}
                  {activeTab?.kind === 'plan' && (
                    <WorkspacePlanPreview tab={activeTab} />
                  )}
                  {activeTab?.kind === 'artifact' && (
                    <HtmlArtifact
                      code={artifact.code}
                      streaming={artifact.streaming}
                      fill
                    />
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
    </div>
  )
}
