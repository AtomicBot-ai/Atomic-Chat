import { useRef, useState } from 'react'
import { ChevronDown, RoundedFolder } from '@/components/icons/setup'
import { X } from '@/components/icons/downloads'
import { Scheduled } from '@/components/icons/Scheduled'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AgentApprovalModeSelect } from '@/containers/AgentApprovalModeSelect'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useModelProvider } from '@/hooks/useModelProvider'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { piEffort } from '@/lib/pi/effort'
import { piModelAvailable } from '@/lib/pi/integrations'
import { useThreads } from '@/hooks/useThreads'
import {
  schedules,
  useSchedules,
  type Draft,
  type InitialReport,
  type Schedule,
} from '@/lib/scheduled/store'
import { Picker, Row, ScheduleDialogContent } from './shared'
import { useLabels, useNext } from './use-schedule'

const group = 'management-panel min-w-0 py-1'
const zones = Intl.supportedValuesOf?.('timeZone') ?? ['UTC']
const workdays = [1, 2, 3, 4, 5]

export type EditorProps = {
  initial: Draft
  initialReport?: InitialReport
  close: (created?: string) => void
  taskId?: string
  revision?: number
  receipt?: string
  openAdvanced?: boolean
}

export function TaskEditor({
  initial,
  initialReport,
  close,
  taskId,
  revision,
  receipt,
  openAdvanced = false,
}: EditorProps) {
  const [d, set] = useState(initial)
  const [review, setReview] = useState(false)
  const unchanged = d.prompt.trim() === initial.prompt.trim()
  const approvedPlan = unchanged ? initial.approvedPlan : undefined
  const [advanced, expand] = useState(openAdvanced || !initial.model)
  const advancedButton = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const { label: l, stamp, day, summary } = useLabels()
  const { t } = useTranslation('chat')
  const linked = useSchedules((st) => st.tasks.find((t) => t.id === taskId))
  const linkedId = linked?.threadId
  const missingThread = useThreads((st) => !!linkedId && !st.threads[linkedId])
  const s = d.schedule
  const next = useNext(s)
  const providers = useModelProvider((st) => st.providers)
  const models = providers
    .filter((p) => p.active !== false)
    .flatMap((p) =>
      p.models
        .filter((m) => piModelAvailable(p, m))
        .map((m) => ({ model: m, provider: p.provider }))
    )
  const chosen = models.find(
    (m) => m.provider === d.provider && m.model.id === d.model
  )
  const effort = chosen && piEffort(chosen.provider, chosen.model)
  const projects = useThreadManagementStore((st) => st.folders)
  const secure = useSecureEnvironments(
    (st) => d.projectId && st.environments[d.projectId]
  )
  const patch = (change: Partial<Draft>) =>
    set((prev) => ({ ...prev, ...change }))
  const calendar = (change: Partial<Schedule>) =>
    patch({ schedule: { ...s, ...change } })
  const frequency =
    s.frequency === 'weekly' && s.weekdays.join() === workdays.join()
      ? 'weekdays'
      : s.frequency
  const choices = (keys: string[]): [string, string][] =>
    keys.map((k) => [k, l(k)])
  const toggle = (key: 'newChat' | 'tools' | 'skills') => (
    <Row title={l(key)}>
      <Switch
        aria-label={l(key)}
        checked={d[key]}
        onCheckedChange={(v) => patch({ [key]: v })}
      />
    </Row>
  )
  const selectFolder = async () => {
    try {
      const path = await getServiceHub()
        .dialog()
        .open({ multiple: false, directory: true })
      if (typeof path === 'string')
        patch({ cwd: (await resolveAgentWorkspaceRoot(path)).path })
    } catch (e) {
      setError(String(e))
    }
  }
  async function save() {
    if (!next || !chosen || !d.prompt.trim() || saving) return
    setSaving(true)
    try {
      const book = await schedules({
        expectedNext: next,
        initialReport,
        kind: 'save',
        resetThread: !!linkedId && !!missingThread,
        taskId,
        revision,
        receipt,
        draft: {
          ...d,
          approvedPlan,
          title: d.title.trim() || d.prompt.trim().slice(0, 80),
          prompt: d.prompt.trim(),
        },
      })
      close(initialReport ? book.tasks.at(-1)?.id : undefined)
    } catch (e) {
      setError(String(e))
      setSaving(false)
    }
  }
  if (review) {
    const back = () => {
      setError('')
      setReview(false)
    }
    const folder = secure
      ? (secure.folders.find((f) => f.canEdit) ?? secure.folders[0])?.path
      : d.cwd
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !saving) back()
        }}
      >
        <ScheduleDialogContent
          key="review"
          className="!max-w-[min(530px,90vw)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 gap-0"
        >
          <DialogTitle className="management-title pl-6 pr-14 pt-5 pb-4">
            {l('confirmSchedule')}
          </DialogTitle>
          <div className="grid gap-3 min-w-0 overflow-y-auto overscroll-contain px-6 text-sm">
            {d.title.trim() && (
              <h3 className="font-semibold">{d.title.trim()}</h3>
            )}
            <p className="whitespace-pre-wrap">{d.prompt.trim()}</p>
            {approvedPlan && (
              <details>
                <summary className="cursor-pointer font-medium">
                  {l('approvedPlan')}
                </summary>
                <p className="mt-2 whitespace-pre-wrap">{approvedPlan}</p>
              </details>
            )}
            {!unchanged && initial.approvedPlan && (
              <p className="text-muted-foreground">{l('planRemoved')}</p>
            )}
            <dl className="management-panel grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-2 p-4 [&_dt]:text-muted-foreground [&_dd]:text-right">
              <dt>{l('repeat')}</dt>
              <dd className="font-medium">{summary(s)}</dd>
              <dt>{l('next')}</dt>
              <dd>
                {linked?.paused && <span>{l('paused')} · </span>}
                {next ? stamp(next, s.zone) : l('invalid')} · {s.zone}
              </dd>
              <dt>{l('folder')}</dt>
              <dd>{folder || l('default')}</dd>
              <dt>{l('model')}</dt>
              <dd>
                {d.model} · {d.provider}
              </dd>
              <dt>{l('access')}</dt>
              <dd>
                {t(d.auto ? 'agentApprovals.skip' : 'agentApprovals.manual')} ·{' '}
                {l(d.newChat ? 'fresh' : 'shared')}
              </dd>
            </dl>
            <p>{l(d.auto ? 'autoHint' : 'manualAccess')}</p>
            <p className="text-muted-foreground">
              {l('local')} {l('catchUp')}
            </p>
          </div>
          <div className="px-6 py-4 max-h-[35vh] overflow-y-auto space-y-2">
            {(!chosen || error) && (
              <p role="alert" className="text-destructive text-sm">
                {error || l('unavailable')}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" disabled={saving} onClick={back}>
                {l('backToEdit')}
              </Button>
              <Button
                disabled={saving || !chosen || !next}
                onClick={() => void save()}
              >
                {l(taskId ? 'update' : 'createSchedule')}
              </Button>
            </div>
          </div>
        </ScheduleDialogContent>
      </Dialog>
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !saving) close()
      }}
    >
      <ScheduleDialogContent
        className="!max-w-[min(600px,calc(100vw-2rem))] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 gap-0"
        onOpenAutoFocus={(event) => {
          if (!openAdvanced || !advancedButton.current) return
          event.preventDefault()
          advancedButton.current.focus({ preventScroll: true })
          advancedButton.current.scrollIntoView({ block: 'start' })
        }}
      >
        <DialogTitle className="management-title flex items-center gap-2 pl-6 pr-14 pt-5 pb-4">
          <Scheduled size={21} className="shrink-0" />
          {taskId ? l('edit') + ' · ' + l('task') : l('when')}
        </DialogTitle>
        <div className="overflow-y-auto overscroll-contain min-w-0 space-y-3 px-6 py-1 text-sm">
          <div className={group}>
            <input
              value={d.title}
              onChange={(e) => patch({ title: e.target.value })}
              placeholder={l('name')}
              aria-label={l('name')}
              className="w-full min-w-0 px-4 pt-2.5 pb-2 bg-transparent font-medium rounded-xl placeholder:text-muted-foreground"
            />
            <Textarea
              autoFocus={!openAdvanced}
              aria-label={l('prompt')}
              placeholder={l('prompt')}
              value={d.prompt}
              onChange={(e) => patch({ prompt: e.target.value })}
              className="min-h-24 max-h-52 resize-none border-0 shadow-none px-4 pt-1 pb-3 rounded-xl dark:bg-transparent focus-visible:ring-0"
            />
          </div>
          <div className={group}>
            <Row title={l('repeat')}>
              <Picker
                title={l('repeat')}
                value={frequency}
                options={choices([
                  'once',
                  'hourly',
                  'daily',
                  'weekdays',
                  'weekly',
                  'monthly',
                ])}
                change={(v) =>
                  calendar({
                    frequency:
                      v === 'weekdays'
                        ? 'weekly'
                        : (v as Schedule['frequency']),
                    interval: 1,
                    weekdays:
                      v === 'weekdays'
                        ? workdays
                        : [new Date(s.date + 'T12:00:00').getDay() || 7],
                  })
                }
              />
            </Row>
            {s.frequency !== 'once' && (
              <Row title={l('step')}>
                <input
                  className="bg-background rounded-lg w-20 text-right px-2 py-1 tabular-nums"
                  aria-label={l('step')}
                  type="number"
                  min={1}
                  max={999}
                  value={s.interval || ''}
                  onChange={(e) =>
                    calendar({ interval: Number(e.target.value) })
                  }
                />
              </Row>
            )}
            {s.frequency === 'weekly' && (
              <div
                className="grid grid-cols-[repeat(auto-fit,minmax(3.2em,1fr))] gap-1 px-3 py-1"
                role="group"
                aria-label={l('days')}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => {
                  const on = s.weekdays.includes(n)
                  return (
                    <Button
                      key={n}
                      size="sm"
                      variant={on ? 'default' : 'ghost'}
                      className="min-w-0 px-1"
                      aria-pressed={on}
                      onClick={() =>
                        calendar({
                          weekdays: on
                            ? s.weekdays.filter((i) => i !== n)
                            : [...s.weekdays, n].sort(),
                        })
                      }
                    >
                      {day(n)}
                    </Button>
                  )
                })}
              </div>
            )}
            <Row title={l(s.frequency === 'once' ? 'date' : 'start')}>
              <input
                aria-label={l('date')}
                type="date"
                className="min-w-0 bg-transparent text-muted-foreground text-right tabular-nums"
                value={s.date}
                onChange={(e) => calendar({ date: e.target.value })}
              />
            </Row>
            <Row title={l('time')}>
              <input
                type="time"
                aria-label={l('time')}
                className="min-w-0 bg-transparent text-muted-foreground text-right tabular-nums"
                value={s.time}
                onChange={(e) => calendar({ time: e.target.value })}
              />
            </Row>
            <Row title={l('zone')}>
              <Picker
                title={l('zone')}
                value={s.zone}
                options={Array.from(new Set([s.zone, 'UTC', ...zones])).map(
                  (z) => [z, z.replaceAll('_', ' ')]
                )}
                change={(zone) => calendar({ zone })}
              />
            </Row>
          </div>
          <Button
            ref={advancedButton}
            variant="ghost"
            className="w-full justify-between px-1 text-muted-foreground"
            aria-expanded={advanced}
            onClick={() => expand(!advanced)}
          >
            {l('advanced')}
            <ChevronDown className={advanced ? 'rotate-180' : ''} />
          </Button>
          {advanced && (
            <div className={group}>
              <Row title={l('model')}>
                <Picker
                  title={l('model')}
                  value={
                    chosen
                      ? String(models.indexOf(chosen))
                      : d.model || l('choose')
                  }
                  options={models.map((m, i) => [
                    String(i),
                    m.model.id + ' · ' + m.provider,
                  ])}
                  change={(i) => {
                    const m = models[Number(i)]
                    patch({
                      provider: m.provider,
                      model: m.model.id,
                      effort: piEffort(m.provider, m.model).level,
                    })
                  }}
                />
              </Row>
              {effort?.supportsThinking && (
                <Row title={l('effort')}>
                  <Picker
                    title={l('effort')}
                    value={d.effort ?? effort.level}
                    options={[
                      'off',
                      'minimal',
                      'low',
                      'medium',
                      'high',
                      'xhigh',
                      'max',
                    ]
                      .filter((k) => effort.map[k] !== null)
                      .map((k) => [k, k])}
                    change={(v) => patch({ effort: v })}
                  />
                </Row>
              )}
              <Row title={l('project')}>
                <Picker
                  title={l('project')}
                  value={d.projectId ?? ''}
                  options={[
                    ['', l('none')],
                    ...projects.map((p) => [p.id, p.name] as [string, string]),
                  ]}
                  change={(v) => patch({ projectId: v || null, cwd: '' })}
                />
              </Row>
              {!secure && (
                <Row title={l('folder')}>
                  <div className="min-w-0 max-w-[65%] flex items-center">
                    <Button
                      className="min-w-0 shrink"
                      variant="ghost"
                      onClick={() => void selectFolder()}
                    >
                      <RoundedFolder />
                      <span className="truncate">{d.cwd || l('default')}</span>
                    </Button>
                    {d.cwd && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={l('default')}
                        onClick={() => patch({ cwd: '' })}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                </Row>
              )}
              <Row title={l('access')}>
                <AgentApprovalModeSelect
                  standardLayout
                  mode={d.auto ? 'skip' : 'manual'}
                  onChange={(v) => patch({ auto: v === 'skip' })}
                  menuTitle={t('agentApprovals.menuTitle')}
                  manualSelectedLabel={t('agentApprovals.manual')}
                  manualLabel={t('agentApprovals.manual')}
                  manualDescription={t('agentApprovals.manualDescription')}
                  skipSelectedLabel={t('agentApprovals.skip')}
                  skipLabel={t('agentApprovals.skip')}
                  skipDescription={t('agentApprovals.skipDescription')}
                  skipConfirmTitle={t('agentApprovals.skipConfirmTitle')}
                  skipConfirmBody={l('autoHint')}
                  skipConfirmCancel={l('cancel')}
                  skipConfirmAccept={t('agentApprovals.skipConfirmAccept')}
                />
              </Row>
              {toggle('tools')}
              {toggle('skills')}
              {toggle('newChat')}
              <Row title={l('notify')}>
                <Picker
                  title={l('notify')}
                  value={d.notify}
                  options={[
                    ['all', l('allNotices')],
                    ['errors', l('errors')],
                    ['off', l('off')],
                  ]}
                  change={(v) => patch({ notify: v as Draft['notify'] })}
                />
              </Row>
            </div>
          )}
        </div>
        <div className="px-6 py-4 min-w-0 max-h-[35vh] overflow-y-auto space-y-2">
          {error && (
            <p role="alert" className="wrap-anywhere text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex gap-2 items-center flex-wrap">
            <div className="mr-auto min-w-0 flex-1 basis-44 text-xs text-muted-foreground">
              {!chosen
                ? l('unavailable')
                : next === null
                  ? l('invalid')
                  : next && (
                      <>
                        {l('next')} · {stamp(next, s.zone)}
                      </>
                    )}
              {chosen && (
                <div className="truncate" title={d.model}>
                  {d.model} · {d.auto ? 'Auto' : 'Manual'}
                </div>
              )}
            </div>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => close()}
            >
              {l('cancel')}
            </Button>
            <Button
              disabled={saving || !d.prompt.trim() || !chosen || !next}
              onClick={() => {
                setError('')
                setReview(true)
              }}
            >
              {l('reviewSchedule')}
            </Button>
          </div>
        </div>
      </ScheduleDialogContent>
    </Dialog>
  )
}
