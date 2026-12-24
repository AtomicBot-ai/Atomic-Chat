import { createContext, useContext, useState } from 'react'
import { RoundedWrench } from '@/components/icons/composer'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { RunSettingsPanel } from '../RunSettingsPanel'

type WorkspaceSettings = {
  threadId: string
  isGenerating: boolean
  closeSidebar: () => void
  register?: (button: HTMLButtonElement | null) => void
}

const WorkspaceSettingsContext = createContext<WorkspaceSettings | null>(null)

export const WorkspaceSettingsProvider = WorkspaceSettingsContext.Provider

export function AssistantSettingsButton() {
  const settings = useContext(WorkspaceSettingsContext)
  if (!settings) return null
  return <SettingsPopover key={settings.threadId} {...settings} />
}

function SettingsPopover({
  register,
  closeSidebar,
  isGenerating,
}: WorkspaceSettings) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const label = t('chat:runSettings.title')
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) closeSidebar()
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={register}
          type="button"
          className="composer-setting-control"
          aria-label={label}
          title={label}
        >
          <RoundedWrench />
        </button>
      </PopoverTrigger>
      <PopoverContent
        callout
        side="top"
        align="end"
        alignOffset={-20}
        arrowPadding={16}
        collisionPadding={12}
        className="composer-menu assistant-settings-popover p-0"
        aria-label={label}
      >
        <RunSettingsPanel
          presentation="popover"
          isGenerating={isGenerating}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
