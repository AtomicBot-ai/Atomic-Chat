import { createContext, useContext } from 'react'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { WorkspacePlanPreviewTab } from '@/stores/workspace-preview-store'

export type Review = {
  threadId: string
  activeId?: string
  locked: boolean
  hasInput: boolean
  execute: (markdown: string) => void
}

export const ReviewContext = createContext<
  | (Review & {
      draft?: { id: string; text: string }
      setDraft: (draft?: { id: string; text: string }) => void
    })
  | null
>(null)

export function planHeading(markdown: string) {
  return /^#{1,6}[ \t]+([^\n]+)(?:\n|$)/.exec(markdown)
}

export function usePlanDocument(id: string, original: string) {
  const context = useContext(ReviewContext)
  const review = useAgentMode((s) =>
    context ? s.planReviews[context.threadId]?.[id] : undefined
  )
  const markdown = review?.markdown ?? original
  const heading = planHeading(markdown)
  const { t } = useTranslation('chat')
  const name = heading?.[1].trim() || t('pi.planMode')
  const summary = markdown
    .slice(heading?.[0].length ?? 0)
    .trim()
    .split(/\n\s*\n/)[0]
    .slice(0, 160)
  const tab: WorkspacePlanPreviewTab = { id, kind: 'plan', name, markdown }
  const draft =
    context?.draft?.id === id && context.activeId === id
      ? context.draft.text
      : undefined
  return { tab, summary, draft, context, skipped: review?.skipped ?? false }
}
