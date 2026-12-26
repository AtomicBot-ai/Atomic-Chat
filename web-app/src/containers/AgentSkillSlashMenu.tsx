import { Fragment, useLayoutEffect, useRef } from 'react'

import {
  Calendar,
  Calculator,
  LoaderCircle,
  Mic,
  FileText,
  Globe,
  Search,
  Puzzle,
} from '@/components/icons/lucide'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { skillTitle } from './agentSkillSlash'

const icons: Record<string, typeof Puzzle> = {
  'audio-transcribe': Mic,
  'apple-calendar': Calendar,
  'browser': Globe,
  'pdf': FileText,
  'xlsx': FileText,
  'research': Search,
  'calculate': Calculator,
  'currency': Calculator,
  'wikipedia': Search,
  'schedule-task': Calendar,
  'apple-notes': FileText,
  'wttr-weather': Globe,
}

export type SkillOption = {
  name: string
  description?: string
  enabled?: boolean
  packageName?: string
  reserved?: boolean
}

type AgentSkillSlashMenuProps = {
  listId?: string
  skills: SkillOption[]
  activeIndex: number
  loading: boolean
  open: boolean
  onSelect: (skill: SkillOption) => void
  onActiveIndexChange: (index: number) => void
  onBrowse?: () => void
  onDismiss?: () => void
  recent?: string[]
}

export function AgentSkillSlashMenu({
  listId,
  skills,
  activeIndex,
  loading,
  open,
  onSelect,
  onActiveIndexChange,
  onBrowse,
  onDismiss,
  recent = [],
}: AgentSkillSlashMenuProps) {
  const { t } = useTranslation()
  const activeOption = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = menu.current
    if (!open || !node) return
    const scrollRegion = node.closest(
      '.chat-start, .project-page, .chat-thread'
    )
    const resize = () => {
      const top = Math.max(
        52,
        (scrollRegion?.getBoundingClientRect().top ?? 0) + 8
      )
      node.style.maxHeight =
        Math.min(360, Math.max(68, node.getBoundingClientRect().bottom - top)) +
        'px'
    }
    resize()
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    if (node.parentElement) observer?.observe(node.parentElement)
    window.addEventListener('resize', resize)
    scrollRegion?.addEventListener('scroll', resize, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resize)
      scrollRegion?.removeEventListener('scroll', resize)
    }
  }, [open, skills.length])
  useLayoutEffect(() => {
    const row = activeOption.current
    const list = menu.current
    if (!open || !row || !list) return
    if (activeIndex === 0) list.scrollTop = 0
    else if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (
      row.offsetTop + row.offsetHeight >
      list.scrollTop + list.clientHeight
    )
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }, [activeIndex, loading, open, skills.length])
  if (!open) return null
  return (
    <div
      ref={menu}
      className="absolute bottom-full z-50 mb-2 w-96 max-w-[calc(100%-1.5rem)] overflow-auto overscroll-contain rounded-2xl bg-popover shadow-md [inset-inline-start:0.75rem] p-1"
      data-testid="agent-skill-slash-menu"
      role="listbox"
      id={listId}
      aria-label={t('common:skills')}
      aria-busy={loading || undefined}
    >
      {loading ? (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
          <LoaderCircle
            size={14}
            className="motion-safe:animate-spin"
            aria-hidden
          />
          {t('common:agentSkill.loading')}
        </div>
      ) : skills.length === 0 ? (
        <div className="px-3 py-3 text-xs text-muted-foreground">
          {t('common:agentSkill.noMatches')}
          {onBrowse && (
            <button
              type="button"
              className="ml-2 underline"
              onClick={onBrowse}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  onDismiss?.()
                }
              }}
            >
              {t('common:taskTools.browseSkills')}
            </button>
          )}
        </div>
      ) : (
        skills.map((skill, index) => {
          const Icon = Object.hasOwn(icons, skill.name)
            ? icons[skill.name]
            : Puzzle
          const example = skill.reserved
            ? t('common:taskTools.examples.' + skill.name, {
                defaultValue: skill.description,
              })
            : skill.packageName || skill.description
          const heading = recent.includes(skill.name)
            ? index === 0
              ? t('common:taskTools.recent')
              : ''
            : index > 0 && recent.includes(skills[index - 1].name)
              ? t('common:taskTools.other')
              : ''
          return (
            <Fragment key={skill.name}>
              {heading && (
                <p className="text-xs text-muted-foreground px-3 py-1">
                  {heading}
                </p>
              )}
              <button
                id={listId + '-' + index}
                ref={index === activeIndex ? activeOption : undefined}
                type="button"
                tabIndex={-1}
                role="option"
                aria-label={onBrowse ? undefined : skill.name}
                aria-description={onBrowse ? undefined : skill.description}
                aria-selected={index === activeIndex}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start aria-selected:bg-accent hover:bg-accent/60"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onActiveIndexChange(index)}
                onClick={() => onSelect(skill)}
              >
                <Icon size={16} className="shrink-0" />
                <span className="grid min-w-0 grid-cols-1 text-xs text-muted-foreground">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground">
                      {skillTitle(skill.name)}
                    </span>
                    <span className="truncate">/{skill.name}</span>
                  </span>
                  <span className="block truncate">
                    {skill.enabled === false
                      ? t('common:taskTools.disabled')
                      : example}
                  </span>
                </span>
              </button>
            </Fragment>
          )
        })
      )}
    </div>
  )
}
