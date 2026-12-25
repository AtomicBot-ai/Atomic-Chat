import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { SecureEnvironment } from '@/services/chat-exec/types'
import type { AgentSkill } from '@/services/agent/skills'

const Skills = lazy(async () => ({
  default: (await import('@/routes/skills/index')).SkillsPage,
}))
const Connectors = lazy(async () => ({
  default: (await import('@/routes/connectors/index')).ConnectorsPage,
}))
const Packages = lazy(async () => ({
  default: (await import('@/routes/settings/pi-packages')).PackagesPage,
}))

export type ToolsPage = 'skills' | 'connectors' | 'packages'
export type ToolsLocation = {
  page: ToolsPage
  query?: string
  installedId?: string
}

export function ToolsHub({
  initial,
  scope,
  planning = false,
  environment,
  onUse,
  onClose,
}: {
  initial: ToolsLocation
  scope?: string
  planning?: boolean
  environment?: SecureEnvironment
  onUse?: (skill: AgentSkill) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [page, setPage] = useState(initial.page)
  const query = page === initial.page ? initial.query : undefined
  const pages: Record<ToolsPage, string> = {
    skills: t('common:skills'),
    connectors: t('common:connectors') + ' · MCP',
    packages: t('common:pluginsMenu.packages'),
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="flex h-[min(85vh,760px)] flex-col gap-3 overflow-hidden rounded-2xl p-4 sm:max-w-5xl lg:max-w-5xl xl:max-w-5xl"
        onClick={(e) => e.stopPropagation()}
      >
        <DialogTitle className="px-2">
          {t('common:taskTools.manage')}
        </DialogTitle>
        <div className="flex flex-wrap gap-1 px-2">
          {(Object.keys(pages) as ToolsPage[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={page === key ? 'secondary' : 'ghost'}
              aria-pressed={page === key}
              onClick={() => setPage(key)}
            >
              {pages[key]}
            </Button>
          ))}
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <Suspense
            fallback={<p role="status">{t('common:piPackages.loading')}</p>}
          >
            {page === 'skills' && (
              <Skills
                embedded
                initialQuery={query}
                onUse={onUse}
                scope={scope}
                planning={planning}
                environment={environment}
              />
            )}
            {page === 'connectors' && (
              <Connectors embedded scope={scope} initialQuery={query} />
            )}
            {page === 'packages' && (
              <Packages
                embedded
                initialQuery={query}
                installedId={initial.installedId}
                scope={scope}
                restricted={planning || Boolean(environment)}
                back={onClose}
              />
            )}
          </Suspense>
        </div>
        <Button
          className="self-end"
          variant="secondary"
          size="sm"
          onClick={onClose}
        >
          {t(onUse ? 'common:taskTools.back' : 'common:close')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
