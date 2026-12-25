import { useEffect, useState, type ReactNode } from 'react'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import {
  useWorkspacePreviewStore,
  type WorkspacePlanPreviewTab,
} from '@/stores/workspace-preview-store'

import {
  planHeading,
  ReviewContext,
  usePlanDocument,
  type Review,
} from '@/hooks/usePlanDocument'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import { toast } from 'sonner'
import { resolveWorkspaceFile } from '@/lib/agent-file-links'
import { statAgentWorkspaceFile } from '@/services/agent/tauri'

// A plan can mention inputs as well as outputs. Warn conditionally for named
// files that actually exist. Only completed tools establish an output status.
function ExistingPlanFiles({
  threadId,
  markdown,
}: {
  threadId: string
  markdown: string
}) {
  const { t } = useTranslation('chat')
  const workspace = useAgentMode((state) => state.workspaces[threadId])
  const [existing, setExisting] = useState<string[]>([])
  useEffect(() => {
    let current = true
    const names = new Set<string>()
    for (const match of markdown.matchAll(
      /\x60([^\x60\n]+)\x60|\]\(([^)\n]+)\)|(?:^|\s)([\w./-]+\.\w+)\b/gm
    )) {
      const path = match[1] || match[2] || match[3]
      if (/\.[\w-]+$/.test(path) && !path.includes('://')) names.add(path)
      if (names.size === 16) break
    }
    if (!workspace || !names.size) return
    void Promise.all(
      [...names].map(async (name) => {
        const file = resolveWorkspaceFile(name, workspace)
        if (!file) return
        try {
          await statAgentWorkspaceFile(file)
          return file.relativePath
        } catch {
          // Missing and inaccessible files are not evidence of an overwrite.
        }
      })
    ).then((paths) => {
      if (current)
        setExisting(paths.filter((path): path is string => Boolean(path)))
    })
    return () => {
      current = false
    }
  }, [markdown, workspace])
  if (!workspace || !existing.length) return null
  return (
    <p
      role="status"
      className="w-full text-xs text-amber-700 dark:text-amber-300 wrap-anywhere"
    >
      {t('pi.existingFiles', { names: existing.join(', ') })}
    </p>
  )
}

export function PlanReviewProvider({
  children,
  ...review
}: Review & { children: ReactNode }) {
  const [draft, setDraft] = useState<{ id: string; text: string }>()
  return (
    <ReviewContext.Provider value={{ ...review, draft, setDraft }}>
      {children}
    </ReviewContext.Provider>
  )
}

export function PlanActions({
  tab,
  preview = false,
}: {
  tab: WorkspacePlanPreviewTab
  preview?: boolean
}) {
  const { t } = useTranslation('chat')
  const { id, markdown } = tab
  const { context, draft, skipped } = usePlanDocument(id, markdown)
  const opened = useWorkspacePreviewStore(
    (s) => s.activeTabId === id && s.preview === 'front'
  )
  if (!context || context.activeId !== id || (!preview && opened)) return null
  const { locked, threadId, setDraft } = context
  const open = () => {
    useRunSettingsPanel.getState().close()
    useWorkspacePreviewStore.getState().openPlan(tab)
  }
  const save = (markdown: string, skipped: boolean) => {
    try {
      useAgentMode
        .getState()
        .savePlanReview(threadId, id, { markdown, skipped })
      return true
    } catch {
      toast.error(t('pi.exportFailed'))
      return false
    }
  }
  if (skipped)
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground"
      >
        {t('pi.planSkipped')}
        <Button
          size="sm"
          variant="link"
          disabled={locked}
          onClick={() => save(markdown, false)}
        >
          {t('pi.reviewAgain')}
        </Button>
      </div>
    )
  if (draft !== undefined)
    return preview ? (
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          disabled={locked || !draft.trim()}
          onClick={() => {
            const text = draft.trim()
            if (!save(text, false)) return
            useWorkspacePreviewStore.getState().openPlan({
              ...tab,
              markdown: text,
              name: planHeading(text)?.[1].trim() || t('pi.planMode'),
            })
            setDraft()
          }}
        >
          {t('pi.saveChanges')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDraft()}>
          {t('common:cancel')}
        </Button>
      </div>
    ) : (
      <Button size="sm" variant="secondary" onClick={open}>
        {t('pi.continueEditing')}
      </Button>
    )
  return (
    <div className="flex flex-wrap items-center gap-1">
      <ExistingPlanFiles
        key={markdown}
        threadId={threadId}
        markdown={markdown}
      />
      <Button
        size="sm"
        disabled={locked || context.hasInput}
        onClick={() => context.execute(markdown)}
      >
        {t('pi.executePlan')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={locked}
        onClick={() => {
          if (!opened) open()
          setDraft({ id, text: markdown })
        }}
      >
        {t('pi.editPlan')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={locked}
        onClick={() => save(markdown, true)}
      >
        {t('common:skip')}
      </Button>
    </div>
  )
}

export function PlanPreview({
  tab,
  children,
}: {
  tab: WorkspacePlanPreviewTab
  children: ReactNode
}) {
  const { draft, context, tab: current } = usePlanDocument(tab.id, tab.markdown)
  const { t } = useTranslation('chat')
  return (
    <div className="flex h-full min-w-0 flex-col">
      {draft !== undefined && context ? (
        <textarea
          autoFocus
          aria-label={t('pi.editPlan')}
          className="m-3 min-h-0 flex-1 resize-none rounded-xl bg-muted/70 p-3 font-mono text-sm select-text"
          value={draft}
          onChange={(event) =>
            context.setDraft({ id: tab.id, text: event.target.value })
          }
        />
      ) : (
        <div className="min-h-0 flex-1">{children}</div>
      )}
      <div className="p-3 empty:hidden">
        <PlanActions tab={current} preview />
      </div>
    </div>
  )
}
