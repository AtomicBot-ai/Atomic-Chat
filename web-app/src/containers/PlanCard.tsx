import { useLayoutEffect, useRef, useState } from 'react'
import { Download, Lightbulb, Maximize2, Minimize2 } from 'lucide-react'
import { fs } from '@janhq/core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPlatformTauri } from '@/lib/platform/utils'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { CopyButton } from './CopyButton'
import { RenderMarkdown } from './RenderMarkdown'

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
  const opened = useWorkspacePreviewStore((state) => state.activeTabId === id)
  const name = t('pi.planMode')
  const openLabel = t('pi.openPlan')
  const toggleLabel = opened ? t('pi.returnPlan') : openLabel
  const body = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)

  useLayoutEffect(() => {
    const content = body.current
    const viewport = content?.parentElement
    if (!content || !viewport) return
    const measure = () =>
      setClipped(content.offsetHeight > viewport.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [opened, markdown])

  const toggle = () => {
    const preview = useWorkspacePreviewStore.getState()
    if (opened) preview.closeTab(id)
    else preview.openPlan({ id, kind: 'plan', name, markdown })
  }

  return (
    <section
      aria-label={name}
      className="relative w-full min-w-0 overflow-hidden rounded-2xl border border-border/75 bg-card text-card-foreground"
    >
      <div className="flex items-center gap-1 px-4 py-2.5 text-muted-foreground">
        <Lightbulb className="size-4 shrink-0" aria-hidden="true" />
        <span className="mr-auto px-1 text-sm font-medium">{name}</span>
        {!opened && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="relative z-10"
              title={t('pi.downloadPlan')}
              aria-label={t('pi.downloadPlan')}
              onClick={() =>
                void savePlan(markdown).catch(() =>
                  toast.error(t('pi.exportFailed'))
                )
              }
            >
              <Download />
            </Button>
            <CopyButton
              className="relative z-10"
              text={markdown}
              ariaLabel={t('common:copy')}
            />
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={toggle}
          className="after:absolute after:inset-0 after:z-[1] after:rounded-2xl"
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-expanded={opened}
        >
          {opened ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </div>
      {!opened && (
        <div className="relative max-h-44 overflow-hidden">
          <div ref={body} inert className="plan-excerpt px-5 pt-2 pb-4">
            <RenderMarkdown content={markdown} isAnimating={false} />
          </div>
          {clipped && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-card via-card/75 to-transparent" />
          )}
        </div>
      )}
    </section>
  )
}
