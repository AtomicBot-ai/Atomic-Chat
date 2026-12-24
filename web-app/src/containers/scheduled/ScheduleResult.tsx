import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { UIMessage } from 'ai'
import { Scheduled } from '@/components/icons/Scheduled'
import { Button } from '@/components/ui/button'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useTranslation } from '@/i18n/react-i18next-compat'
import i18n from '@/i18n/setup'
import { blankDraft } from '@/lib/scheduled/proposal'
import { scheduleSource } from '@/lib/scheduled/report'
import { TaskEditor, type EditorProps } from './TaskEditor'

// A saved execution turn keeps the language in which it was submitted.
const executeLabels = Object.values(i18n.resources).flatMap(({ chat }) => {
  const label = (chat?.pi as { executePlan?: string } | undefined)?.executePlan
  return label ? [label] : []
})

export function ScheduleResult({
  thread,
  model,
  messages,
}: {
  thread: Thread
  model?: ThreadModel
  messages: UIMessage[]
}) {
  const { t } = useTranslation('chat')
  const navigate = useNavigate()
  const [editor, setEditor] = useState<Omit<EditorProps, 'close'>>()
  const source = scheduleSource(messages, executeLabels)
  if (!source) return null

  function open() {
    if (!source) return
    const { prompt, approvedPlan, report, completed } = source
    const base = blankDraft(thread.id, model ?? thread.model)
    setEditor({
      initial: {
        ...base,
        title: thread.title || prompt.slice(0, 80),
        prompt,
        approvedPlan,
        auto: useAgentMode.getState().getApprovalMode(thread.id) === 'skip',
      },
      initialReport: { threadId: thread.id, report, completed },
    })
  }
  return (
    <div className="mt-2">
      <Button size="sm" variant="secondary" onClick={open}>
        <Scheduled size={16} />
        {t('scheduled.scheduleThis')}
      </Button>
      {editor && (
        <TaskEditor
          {...editor}
          close={(created) => {
            setEditor(undefined)
            if (created) void navigate({ to: '/scheduled', hash: created })
          }}
        />
      )}
    </div>
  )
}
