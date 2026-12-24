import { useLayoutEffect, useRef, type RefObject } from 'react'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useAppReducedMotion } from '@/hooks/useAppReducedMotion'
import {
  animateSwitch,
  composerDestination,
  takeSwitch,
} from '@/lib/pi/composer-switch'
import { useNavigate } from '@tanstack/react-router'
import {
  CalendarDays,
  FolderOpen,
  Globe,
  Lightbulb,
  MessageCircle,
} from '@/components/icons/lucide'
import { AgentRailIcon } from '@/components/icons/robot-head'
import { useMenuDialogAction } from '@/components/ui/use-menu-dialog-action'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { usePrompt } from '@/hooks/usePrompt'
import type { ChatMode } from '@/lib/pi/navigation'
import { useTaskWorkspaceFolder } from '@/hooks/useTaskWorkspaceFolder'
import { TaskFolderButton } from '../TaskWorkspacePicker'

type StartProps = {
  mode: ChatMode
  projectId?: string
  view: 'new' | 'project'
  editor: RefObject<HTMLTextAreaElement | null>
  disabled: boolean
}

export function StartModeControl({
  mode,
  projectId,
  view,
  editor,
  disabled,
}: StartProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // Resume only the task this editor just left. A fresh Chat must never
  // inherit the previous task's working directory or permissions.
  const resume = useRef(false)
  const reduced = useAppReducedMotion()
  useLayoutEffect(() => {
    const selection = takeSwitch(mode, projectId)
    if (!selection) return
    if (!reduced && editor.current) animateSwitch(editor.current, selection)
    resume.current = mode === 'chat'
    const { start, end, direction } = selection
    editor.current?.focus({ preventScroll: true })
    editor.current?.setSelectionRange(start, end, direction)
  }, [editor, mode, projectId, reduced])

  function changeMode(target: ChatMode) {
    if (target === mode || disabled) return
    void navigate(
      composerDestination(
        target,
        editor.current,
        view,
        projectId,
        resume.current
      )
    )
  }

  return (
    <RadioGroup
      className="atomic-segmented-control home-mode-control"
      data-second-selected={mode === 'agent' || undefined}
      aria-label={t('chat:pi.mode')}
      orientation="horizontal"
      value={mode}
      disabled={disabled}
      onValueChange={(value) =>
        changeMode(value === 'agent' ? 'agent' : 'chat')
      }
    >
      {(['chat', 'agent'] as const).map((value) => {
        const Icon = value === 'chat' ? MessageCircle : AgentRailIcon
        const label = t(`chat:pi.${value}`)
        return (
          <RadioGroupItem
            variant="segment"
            key={value}
            value={value}
            aria-label={label}
            title={label}
          >
            <Icon aria-hidden />
            <span>{label}</span>
          </RadioGroupItem>
        )
      })}
    </RadioGroup>
  )
}

export function TaskStartActions({
  active,
  projectId,
  draftKey,
  editor,
  disabled,
}: {
  projectId?: string
  active: boolean
  draftKey: string
  editor: StartProps['editor']
  disabled: boolean
}) {
  const { t } = useTranslation()
  const folder = useTaskWorkspaceFolder(projectId)
  const menu = useMenuDialogAction()
  const topic = t('chat:pi.researchTopic')
  const examples = [
    {
      icon: FolderOpen,
      title: t('chat:pi.summarizeFolder'),
      prompt: t('chat:pi.summaryPrompt'),
      needsFolder: true,
    },
    {
      icon: CalendarDays,
      title: t('chat:pi.reviewWeek'),
      prompt: t('chat:pi.weeklyPrompt'),
      needsFolder: true,
    },
    {
      icon: Globe,
      title: t('chat:pi.research'),
      prompt: t('chat:pi.researchPrompt', { topic }),
      needsFolder: false,
      select: topic,
    },
  ]

  function insert({ prompt, needsFolder, select }: (typeof examples)[number]) {
    const drafts = usePrompt.getState()
    const previous = drafts.getDraft(draftKey)
    const lines = previous ? previous.split('\n') : []
    if (examples.some((item) => item.prompt === lines.at(-1))) lines.pop()
    drafts.setDraft(draftKey, [...lines, prompt].join('\n'))
    menu.openAfterMenu(() => {
      const input = editor.current
      if (!input) return
      input.focus({ preventScroll: true })
      const start = select ? input.value.lastIndexOf(select) : -1
      if (select && start >= 0) {
        input.setSelectionRange(start, start + select.length)
      } else {
        input.setSelectionRange(input.value.length, input.value.length)
      }
      if (needsFolder && !folder.path && !folder.secure) folder.select()
    })
  }

  return (
    <div
      inert={!active}
      aria-hidden={!active}
      className="agent-start-actions flex min-w-0 items-center gap-1"
    >
      <TaskFolderButton folder={folder} inline disabled={disabled} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menu.trigger}
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            aria-label={t('chat:pi.examples')}
            title={t('chat:pi.examples')}
          >
            <Lightbulb />
            <span>{t('chat:pi.examples')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={menu.onCloseAutoFocus}
        >
          {examples.map((example) => (
            <DropdownMenuItem
              key={example.title}
              onSelect={() => insert(example)}
            >
              <example.icon /> {example.title}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
