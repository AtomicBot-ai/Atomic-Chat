import { describe, it, expect, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { localDate, type Draft } from './store'
import { propose, scheduleRequest, readCards, forgetCard } from './proposal'

vi.mock('@tauri-apps/api/core', async (load) => ({
  ...(await load<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))
const draft: Draft = {
  title: 'Review',
  prompt: 'Summarize updates',
  provider: 'mlx',
  model: 'tiny',
  auto: false,
  cwd: '/project',
  newChat: false,
  notify: 'all',
  tools: true,
  skills: true,
  schedule: {
    date: '2026-01-01',
    time: '09:00',
    zone: 'Europe/Moscow',
    frequency: 'daily',
    interval: 3,
    weekdays: [],
  },
}
const task = {
  id: 'a',
  draft,
  revision: 5,
  runs: [],
  paused: false,
  next: 1000,
}

describe('schedule_task proposals', () => {
  it('changes only the explicit schedule, keeping model, permissions and workspace pinned', () => {
    const args = {
      action: 'update',
      time: '13:00',
      auto: true,
      provider: 'other',
      cwd: '/',
    }
    const card = propose(args, draft, task)
    expect(card).toMatchObject({
      taskId: 'a',
      revision: 5,
      draft: { ...draft, schedule: { ...draft.schedule, time: '13:00' } },
    })
    expect(task.draft.schedule.time).toBe('09:00')
  })
  it('asks for missing time, weekday, date and task identity instead of guessing', () => {
    expect(() =>
      propose({ action: 'create', frequency: 'daily' }, draft)
    ).toThrow()
    expect(() =>
      propose({ action: 'create', frequency: 'once', time: '10:00' }, draft)
    ).toThrow()
    expect(() =>
      propose({ action: 'create', frequency: 'weekly', time: '10:00' }, draft)
    ).toThrow()
    expect(() => propose({ action: 'resume' }, draft)).toThrow()
  })
  it('returns a preview without sending any mutations to the scheduler', async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce({ tasks: [], receipts: {} })
      .mockResolvedValueOnce(1000)
    const result = await scheduleRequest('source', {
      action: 'create',
      prompt: 'Report',
      time: '10:00',
      frequency: 'weekly',
      weekdays: [1, 5],
    })
    const receipt = JSON.parse(result).scheduledProposal
    expect(typeof receipt).toBe('string')
    expect(result).not.toContain('Report')
    expect(readCards().find((p) => p.receipt === receipt)?.draft).toMatchObject(
      {
        title: 'Report',
        schedule: { weekdays: [1, 5] },
      }
    )
    forgetCard(receipt)
    expect(readCards().some((p) => p.receipt === receipt)).toBe(false)
    expect(vi.mocked(invoke).mock.calls.map(([id]) => id)).toEqual([
      'scheduled_tasks',
      'scheduled_preview',
    ])
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual({ change: null })
  })
  it('anchors new schedules in the chosen zone', () => {
    const now = new Date('2026-12-31T22:00:00Z')
    expect(localDate('Europe/Moscow', now)).toBe('2027-01-01')
    expect(localDate('America/New_York', now)).toBe('2026-12-31')
  })
})

it('anchors an unspecified hourly start to the current minute in the task time zone', () => {
  const { draft: result } = propose(
    { action: 'create', frequency: 'hourly', interval: 2, prompt: 'Update' },
    draft,
    undefined,
    new Date('2026-12-31T21:17:42Z')
  )
  expect(result.schedule).toMatchObject({
    date: '2027-01-01',
    time: '00:17',
    interval: 2,
    frequency: 'hourly',
  })
  expect(result.newChat).toBe(false)
})

it('keeps approval for a time change and drops it for new instructions', () => {
  const withPlan = {
    ...task,
    draft: { ...draft, approvedPlan: 'Read the notes' },
  }
  expect(
    propose({ action: 'update', time: '10:00' }, draft, withPlan).draft
      .approvedPlan
  ).toBe('Read the notes')
  expect(
    propose({ action: 'update', prompt: 'Archive notes' }, draft, withPlan)
      .draft.approvedPlan
  ).toBeUndefined()
})
