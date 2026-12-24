import { Folder } from '@/components/icons/lucide'
import { type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconListCheck } from '@/components/icons/tabler'
import { IconBulb, IconCheck, IconFileText, IconLoader2, IconPlus, IconWorld, IconX } from '@/components/icons/tabler'
import { ComposerBulb } from '@/components/icons/composer'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMenuDialogAction } from '@/components/ui/use-menu-dialog-action'
import { AnimatePresence, motion } from 'motion/react'
import { useAppReducedMotion } from '@/hooks/useAppReducedMotion'
import { useReasoningEffort } from '@/hooks/useReasoningEffort'
import { useTranslation } from '@/i18n/react-i18next-compat'
import WebSearchToggle from './WebSearchToggle'

function Option({
  icon,
  label,
  checked,
  pending,
  restriction,
  onToggle,
}: {
  icon: ReactNode
  label: string
  checked: boolean
  pending?: boolean
  restriction?: string
  onToggle: () => void
}) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-label={label}
      aria-checked={checked}
      aria-busy={pending || undefined}
      disabled={Boolean(restriction) || pending}
      onSelect={(event) => {
        event.preventDefault()
        onToggle()
      }}
    >
      {icon}
      <span className="min-w-0 flex-1">
        {label}
        {restriction && (
          <span className="block text-[0.86em] leading-snug text-muted-foreground">
            {restriction}
          </span>
        )}
      </span>
      {pending ? (
        <IconLoader2 className="animate-spin" />
      ) : (
        checked && <IconCheck />
      )}
    </DropdownMenuItem>
  )
}

type Props = {
  className: string
  onChooseFolder?: () => void
  onAttach: () => void
  initialMessage: boolean
  projectId?: string
  threadId?: string
  searchSupported: boolean
  ingesting: boolean
  disabled: boolean
  chipSlot: HTMLElement | null
  compact: boolean
  homeSlots?: {
    mode: 'chat' | 'agent'
    chat: HTMLElement | null
    agent: HTMLElement | null
  }
  showReasoningChip?: boolean
  agentPlan?: {
    enabled: boolean
    locked: boolean
    onChange: (enabled: boolean) => void
  }
}

export function ComposerPlusMenu({
  className,
  onChooseFolder,
  onAttach,
  initialMessage,
  projectId,
  threadId,
  searchSupported,
  ingesting,
  disabled,
  chipSlot,
  compact,
  homeSlots,
  showReasoningChip = true,
  agentPlan: plan,
}: Props) {
  const agentPlan = homeSlots?.mode === 'chat' ? undefined : plan
  const { t } = useTranslation()
  const { trigger, openAfterMenu, onCloseAutoFocus } = useMenuDialogAction()
  const reasoning = useReasoningEffort()
  const reasoningOn = Boolean(reasoning.shownLevel)
  const restriction = !reasoning.levels.length
    ? t('common:reasoningEffort.unavailable')
    : !reasoning.canDisable
      ? t('chat:composer.reasoningRequired')
      : undefined

  const reducedMotion = useAppReducedMotion()

  const chip = (
    label: string,
    icon: ReactNode,
    dismiss: string,
    remove: () => void,
    { pending = false, locked = false, showLabel = !compact } = {}
  ) => (
    <button
      type="button"
      className="composer-chip"
      title={dismiss}
      aria-label={dismiss}
      disabled={disabled || pending || locked}
      onClick={() => {
        remove()
        trigger.current?.focus()
      }}
    >
      {pending ? <IconLoader2 className="animate-spin" /> : icon}
      {showLabel && <span className="truncate">{label}</span>}
      <IconX aria-hidden />
    </button>
  )

  const reasoningChip =
    (homeSlots || showReasoningChip) && reasoningOn &&
    (reasoning.canToggle ? (
      chip(
        t('common:reasoning'),
        <ComposerBulb />,
        t('chat:composer.disableReasoning'),
        () => reasoning.setReasoningEnabled(false)
      )
    ) : (
      <span
        className="composer-chip"
        title={restriction}
        role="img"
        aria-label={restriction}
      >
        <ComposerBulb />
        {!compact && <span className="truncate">{t('common:reasoning')}</span>}
      </span>
    ))

  const planChip = plan?.enabled && chip(
    t('chat:pi.planMode'),
    <IconListCheck />,
    t('chat:pi.exitPlanMode'),
    () => plan.onChange(false),
    { locked: plan.locked, showLabel: true }
  )

  // Keep the search controller mounted across menu closes. The toolbar
  // measures the chips alongside Connectors when folding the model picker.
  return (
    <WebSearchToggle
      initialMessage={initialMessage}
      projectId={projectId}
      threadId={threadId}
      renderControl={(search) => {
        const blocked = search.block
          ? t(
              search.block === 'network'
                ? 'common:secureEnvironmentBlock.webSearchOffline'
                : 'common:secureEnvironmentBlock.notAllowed'
            )
          : !search.available
            ? t('chat:composer.searchNotConfigured')
            : !searchSupported
              ? t('chat:composer.searchUnsupported')
              : undefined
        const searchOn = search.enabled && searchSupported
        return (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={trigger}
                  variant="ghost"
                  size="icon-sm"
                  className={className}
                  aria-label={t(
                    agentPlan ? 'chat:pi.composerActions' : 'chat:composer.add'
                  )}
                  disabled={disabled}
                  data-testid="composer-attach"
                >
                  {ingesting ? (
                    <IconLoader2 className="animate-spin" />
                  ) : (
                    <IconPlus className="size-5" />
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="start"
                sideOffset={14}
                className="chat-action-menu composer-plus-menu"
                onCloseAutoFocus={onCloseAutoFocus}
              >
                <DropdownMenuItem onSelect={onAttach}>
                  <IconFileText />
                  {t(
                    agentPlan
                      ? 'chat:composer.attachFiles'
                      : 'chat:composer.file'
                  )}
                </DropdownMenuItem>
                {onChooseFolder && (
                  <DropdownMenuItem onSelect={() => openAfterMenu(onChooseFolder)}>
                    <Folder size={16} />
                    Choose folder
                  </DropdownMenuItem>
                )}
                {agentPlan && (
                  <DropdownMenuItem
                    role="menuitemcheckbox"
                    aria-checked={agentPlan.enabled}
                    disabled={agentPlan.locked}
                    onSelect={() => agentPlan.onChange(!agentPlan.enabled)}
                  >
                    <IconListCheck />
                    <span className="flex-1">{t('chat:pi.planMode')}</span>
                    {agentPlan.enabled && <IconCheck />}
                  </DropdownMenuItem>
                )}
                <Option
                  icon={<IconWorld />}
                  label={t('chat:composer.webSearch')}
                  checked={searchOn}
                  pending={search.pending}
                  restriction={blocked}
                  onToggle={search.toggle}
                />
                <Option
                  icon={<IconBulb />}
                  label={t('common:reasoning')}
                  checked={reasoningOn}
                  restriction={restriction}
                  onToggle={() => reasoning.setReasoningEnabled(!reasoningOn)}
                />
              </DropdownMenuContent>
            </DropdownMenu>
            {/* Share the mode layer so options and their triggers move together.
                The web search action stays mounted in the common toolbar slot. */}
            {homeSlots?.chat && createPortal(reasoningChip, homeSlots.chat)}
            {homeSlots?.agent && createPortal(planChip, homeSlots.agent)}
            {chipSlot &&
              createPortal(
                <>
                  {!homeSlots && planChip}
                  {searchOn &&
                    chip(
                      t('common:webSearchToggleTooltip'),
                      <IconWorld />,
                      t('chat:composer.disableWebSearch'),
                      search.toggle,
                      { pending: search.pending }
                    )}
                  {!homeSlots && (reducedMotion ? (
                    reasoningChip
                  ) : (
                    <AnimatePresence initial={false}>
                      {reasoningChip && (
                        <motion.span
                          key="reasoning"
                          className="inline-flex min-w-0 max-w-full"
                          initial={{ width: 0, opacity: 0, overflow: 'clip' }}
                          animate={{
                            width: 'auto',
                            opacity: 1,
                            transitionEnd: { overflow: 'visible' },
                          }}
                          exit={{ width: 0, opacity: 0, overflow: 'clip' }}
                          transition={{
                            duration: 0.16,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                        >
                          {reasoningChip}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  ))}
                </>,
                chipSlot
              )}
          </>
        )
      }}
    />
  )
}
