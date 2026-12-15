import { act, render, screen, fireEvent, cleanup } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import {
  expectNoHorizontalOverflow,
  setTheme,
  setFontSize,
  settle,
  withTranslations,
} from '@/test/layout'
import { schedules, useSchedules, type Draft } from '@/lib/scheduled/store'
import { ScheduledPage } from './ScheduledPage'
import { seedServiceHub } from '@/test/service-hub'
import { MessageItem } from '../MessageItem'
import { ScheduleCard } from './ScheduleCard'

vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/scheduled/store', async (load) => ({
  ...(await load<typeof import('@/lib/scheduled/store')>()),
  schedules: vi.fn(),
  preview: async () => Date.now() + 10000,
}))
vi.mock('@/lib/scheduled/proposal', () => ({
  blankDraft: () => draft,
  readCards: () => [
    { action: 'create', draft, receipt: 'confirm', example: '110 → 120 → 130' },
  ],
  forgetCard: vi.fn(),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: (select: (state: unknown) => unknown) =>
    select({ providers: [{ provider: 'mlx', models: [{ id: draft.model }] }] }),
}))
vi.mock('@/lib/pi/effort', async (load) => ({
  ...(await load<typeof import('@/lib/pi/effort')>()),
  piEffort: () => ({ level: 'off', supportsThinking: false }),
}))
vi.mock('@/lib/pi/integrations', async (load) => ({
  ...(await load<typeof import('@/lib/pi/integrations')>()),
  piModelAvailable: () => true,
}))

const draft: Draft = {
  title:
    'A long scheduled review of changes to the project and its release documentation',
  prompt: 'Summarize updates',
  provider: 'mlx',
  model: 'large-model-identifier-'.repeat(7),
  auto: true,
  cwd: '/project',
  newChat: false,
  notify: 'all',
  tools: true,
  skills: true,
  schedule: {
    date: '2026-01-01',
    time: '09:00',
    zone: 'Europe/Moscow',
    frequency: 'weekly',
    interval: 3,
    weekdays: [1, 2, 4, 6],
  },
}
afterEach(() => {
  cleanup()
})
for (const width of [1024, 1280])
  for (const size of ['13px', '20px'])
    for (const theme of ['light', 'dark'] as const) {
      it(
        'keeps task actions visible at ' + width + ' ' + size + ' ' + theme,
        async () => {
          await page.viewport(width, 800)
          setFontSize(size)
          setTheme(theme)
          useSchedules.setState({
            loaded: true,
            tasks: [
              {
                id: 'one',
                revision: 1,
                next: Date.now(),
                draft,
                runs: [],
                paused: false,
              },
            ],
          })
          render(
            withTranslations(
              <div style={{ width: width - 256 }}>
                <ScheduledPage />
                <ScheduleCard
                  proposal={{ action: 'create', draft, receipt: 'abc' }}
                />
              </div>
            )
          )
          await act(async () => {
            await settle()
          })
          expectNoHorizontalOverflow(screen.getByRole('main'))
          expectNoHorizontalOverflow(
            document.querySelector<HTMLElement>('section')!
          )
          fireEvent.click(screen.getByRole('button', { name: 'Add' }))
          const dialog = await screen.findByRole('dialog')
          fireEvent.click(
            screen.getByRole('button', { name: 'Advanced settings' })
          )
          await act(async () => {
            await settle(dialog)
          })
          expectNoHorizontalOverflow(dialog)
          expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(800)
        }
      )
    }

it('only saves the proposed schedule when the user confirms the card', async () => {
  seedServiceHub()
  useSchedules.setState({ loaded: true, tasks: [], receipts: {} })
  render(
    withTranslations(
      <MessageItem
        isFirstMessage={false}
        isLastMessage
        status="ready"
        hideActions
        message={{
          id: 'preview',
          role: 'assistant',
          parts: [
            {
              type: 'tool-schedule_task',
              toolCallId: 'schedule',
              state: 'output-available',
              input: { action: 'create' },
              output: JSON.stringify({ scheduledProposal: 'confirm' }),
            },
          ],
        }}
      />
    )
  )
  const button = await screen.findByRole('button', { name: 'Schedule' })
  expect(screen.getByText('110 → 120 → 130')).toBeVisible()
  expect(screen.queryByTestId('tool-activity-group')).toBeNull()
  await act(async () => {
    await settle()
  })
  expect(schedules).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(button)
  })
  expect(schedules).toHaveBeenCalledExactlyOnceWith({
    kind: 'save',
    draft,
    receipt: 'confirm',
    revision: undefined,
    taskId: undefined,
  })
})
