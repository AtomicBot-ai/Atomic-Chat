import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle } from '@/components/ui/dialog'
import { RenderMarkdown } from '@/containers/RenderMarkdown'
import { readReport, type Report, type Run } from '@/lib/scheduled/store'
import { ScheduleDialogContent } from './shared'
import { useLabels } from './use-schedule'

export function RunReport({
  run,
  zone,
  close,
}: {
  run: Run
  zone: string
  close: () => void
}) {
  const { label: l, stamp } = useLabels()
  const [report, setReport] = useState<Report | null>()
  useEffect(() => {
    let active = true
    void readReport(run.id).then(
      (value) => {
        if (active) setReport(value)
      },
      () => {
        if (active) setReport(null)
      }
    )
    return () => {
      active = false
    }
  }, [run.id])
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <ScheduleDialogContent className="!max-w-[min(800px,94vw)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden">
        <DialogTitle className="pr-8 leading-snug">
          {l(run.original ? 'originalReport' : 'report')} ·{' '}
          {stamp(run.finished ?? run.due, zone)}
        </DialogTitle>
        <div className="min-w-0 overflow-auto space-y-4 text-sm">
          {report === null && <p role="alert">{l('reportUnavailable')}</p>}
          {report === undefined && <p role="status">{l('loadingReport')}</p>}
          {report?.text && <RenderMarkdown content={report.text} />}
          {report?.files.map(({ name, content }) => (
            <section key={name} className="management-panel p-4 space-y-3">
              <h3 className="font-medium">{name}</h3>
              {/\.(md|markdown)$/i.test(name) ? (
                <RenderMarkdown content={content} />
              ) : (
                <pre className="whitespace-pre-wrap wrap-anywhere">
                  {content}
                </pre>
              )}
            </section>
          ))}
        </div>
        <Button
          className="justify-self-end"
          variant="secondary"
          onClick={close}
        >
          {l('backToHistory')}
        </Button>
      </ScheduleDialogContent>
    </Dialog>
  )
}
