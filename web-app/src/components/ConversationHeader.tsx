import { useFeatureDiscovery } from '@/stores/feature-discovery'
import { useEffect, type ReactNode } from 'react'
import { DiscoveryMark } from '@/components/FeatureDiscovery'
import HeaderPage from '@/containers/HeaderPage'
import { currentDesktopPlatform } from '@/constants/integrations'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  homeFor,
  startProjectChat,
  useChatMode,
  type ChatMode,
} from '@/lib/pi/navigation'
import { cn } from '@/lib/utils'

function ModeSwitch({
  mode,
  projectId,
}: {
  mode: ChatMode
  projectId?: string
}) {
  const navigate = useNavigate()
  const visit = useFeatureDiscovery((state) => state.visit)
  useEffect(() => {
    if (mode === 'agent') visit('agent')
  }, [mode, visit])
  const { t } = useTranslation()
  return (
    <div
      role="group"
      aria-label={t('chat:pi.mode')}
      className="pointer-events-auto inline-grid max-w-full grid-cols-2 items-center rounded-full bg-muted p-0.5"
    >
      {(['chat', 'agent'] as const).map((value) => (
        <button
          type="button"
          key={value}
          aria-pressed={mode === value}
          className={cn(
            'relative min-w-0 truncate rounded-full px-4 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-20',
            mode === value && 'bg-background text-foreground shadow-sm'
          )}
          onClick={() => {
            if (mode !== value)
              void navigate(
                projectId
                  ? startProjectChat(projectId, value)
                  : { to: homeFor(value) }
              )
          }}
        >
          {t(`chat:pi.${value}`)}
          {value === 'agent' && mode !== 'agent' && (
            <DiscoveryMark target="agent" />
          )}
        </button>
      ))}
    </div>
  )
}

export default function ConversationHeader({
  children,
  mode,
  threadId,
  showModeSwitch = false,
  projectId,
}: {
  children?: ReactNode
  threadId?: string
  mode: ChatMode
  projectId?: string
  showModeSwitch?: boolean
}) {
  const desktop = Boolean(currentDesktopPlatform())
  useEffect(() => {
    useChatMode.getState().select(mode, threadId)
  }, [mode, threadId])
  return (
    <HeaderPage
      center={
        desktop &&
        showModeSwitch && <ModeSwitch mode={mode} projectId={projectId} />
      }
    >
      {children}
    </HeaderPage>
  )
}
