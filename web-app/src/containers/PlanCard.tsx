import { Download } from '@/components/icons/lucide'
import { usePlanDocument } from '@/hooks/usePlanDocument'
import { PlanActions } from './PlanReview'
import { TaskCard } from './TaskDocument'
import { fs } from '@janhq/core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPlatformTauri } from '@/lib/platform/utils'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import { CopyButton } from './CopyButton'
async function savePlan(markdown: string) {
  const name = 'plan.md'
  if (isPlatformTauri()) {
    const path = await getServiceHub()
      .dialog()
      .save({
        defaultPath: name,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
    if (path) await fs.writeFileSync(path, markdown)
    return
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  )
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function PlanCard({ id, markdown }: { id: string; markdown: string }) {
  const { t } = useTranslation('chat')
  const opened = useWorkspacePreviewStore(
    (state) => state.activeTabId === id && state.preview === 'front'
  )
  const { tab, summary } = usePlanDocument(id, markdown)
  const label = opened ? t('pi.returnPlan') : t('pi.openPlan')
  const toggle = () => {
    const preview = useWorkspacePreviewStore.getState()
    if (opened) preview.closeTab(id)
    else {
      useRunSettingsPanel.getState().close()
      preview.openPlan(tab)
    }
  }
  return (
    <section
      aria-label={t('pi.planMode')}
      className="my-2 flex w-full min-w-0 flex-col items-start gap-2"
    >
      <TaskCard
        name={tab.name}
        source="plan"
        label={label}
        summary={summary}
        open={toggle}
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="relative"
              title={t('pi.downloadPlan')}
              aria-label={t('pi.downloadPlan')}
              onClick={() =>
                void savePlan(tab.markdown).catch(() =>
                  toast.error(t('pi.exportFailed'))
                )
              }
            >
              <Download />
            </Button>
            <CopyButton
              className="relative"
              text={tab.markdown}
              ariaLabel={t('common:copy')}
            />
          </>
        }
      />
      <PlanActions tab={tab} />
    </section>
  )
}
