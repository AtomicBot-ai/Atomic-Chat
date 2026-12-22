import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from '@testing-library/react'
import type { ComponentProps } from 'react'
import { page } from '@vitest/browser/context'
import i18n from '@/i18n/setup'
import { afterEach, expect, it, vi } from 'vitest'
import {
  expectNoHorizontalOverflow,
  expectVerticallyCentered,
  setTheme,
  setFontSize,
  settle,
  withTranslations,
} from '@/test/layout'
import { schedules, useSchedules, type Draft } from '@/lib/scheduled/store'
import { ScheduledNavRow } from '@/components/left-sidebar/ScheduledNavRow'
import { SidebarMenu, SidebarProvider } from '@/components/ui/sidebar'
import { useThreads } from '@/hooks/useThreads'
import { useThreadReadStatus } from '@/stores/thread-read-store'
import { ScheduledPage } from './ScheduledPage'
import { seedServiceHub } from '@/test/service-hub'
import { MessageItem } from '../MessageItem'
import { ScheduleCard } from './ScheduleCard'

vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
  Link: ({ to, ...props }: ComponentProps<'a'> & { to: string }) => (
    <a href={to} {...props} />
  ),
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
  useThreadReadStatus.getState().clearAll()
  useThreads.setState({ threads: {}, currentThreadId: undefined })
})

function ScheduledView() {
  return (
    <SidebarProvider>
      <SidebarMenu className="w-56 shrink-0">
        <ScheduledNavRow active />
      </SidebarMenu>
      <ScheduledPage />
    </SidebarProvider>
  )
}

const unreadLabel = { name: 'Unread messages' }

it('keeps the Scheduled indicator until every unread run chat is read', async () => {
  const runs = ['recent', 'recent', 'older'].map((threadId, index) => ({
    id: String(index),
    threadId,
    status: 'completed' as const,
    manual: false,
    due: Date.now() - index * 1000,
  }))
  const task = {
    id: 'one',
    revision: 1,
    next: null,
    draft,
    runs,
    paused: false,
  }
  useSchedules.setState({ loaded: true, tasks: [task] })
  useThreads.setState({
    threads: {
      recent: { id: 'recent', title: 'Recent', updated: 2 },
      older: { id: 'older', title: 'Older', updated: 1 },
    },
  })
  const { markUnread } = useThreadReadStatus.getState()
  markUnread('unrelated')
  render(withTranslations(<ScheduledView />))
  const link = screen.getByRole('link')
  const row = screen.getByText(draft.title).closest('button')!
  const dot = (element: HTMLElement) =>
    within(element).queryByRole('img', unreadLabel)
  expect(dot(link)).toBeNull()
  expect(dot(row)).toBeNull()
  act(() => markUnread('older'))
  expect(dot(link)).toBeVisible()
  expect(dot(row)).toBeVisible()
  act(() => markUnread('recent'))
  fireEvent.click(row)
  const history = await screen.findByRole('dialog')
  expect(within(history).getAllByRole('img', unreadLabel)).toHaveLength(2)
  act(() => useThreads.getState().setCurrentThreadId('recent'))
  expect(within(history).getAllByRole('img', unreadLabel)).toHaveLength(1)
  fireEvent.keyDown(history, { key: 'Escape' })
  await settle()
  expect(dot(link)).toBeVisible()
  act(() => useThreads.getState().setCurrentThreadId('older'))
  expect(dot(link)).toBeNull()
  expect(dot(row)).toBeNull()
  act(() => markUnread('recent'))
  expect(dot(link)).toBeVisible()
  act(() => useSchedules.setState({ tasks: [] }))
  expect(dot(link)).toBeNull()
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
                threadId: 'shared',
                runs: [],
                paused: false,
              },
            ],
          })
          useThreadReadStatus.getState().markUnread('shared')
          render(
            withTranslations(
              <div style={{ width }}>
                <ScheduledView />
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
          const link = screen.getByRole('link', { name: /Scheduled/ })
          expectNoHorizontalOverflow(link)
          for (const text of ['Scheduled', draft.title]) {
            const label = screen.getByText(text, { selector: 'span' })
            const dot = within(label.parentElement!).getByRole(
              'img',
              unreadLabel
            )
            expect(dot).toBeVisible()
            expectVerticallyCentered(dot, label)
          }
          expectNoHorizontalOverflow(
            document.querySelector<HTMLElement>('section')!
          )
          fireEvent.click(screen.getByRole('button', { name: 'Add' }))
          const dialog = await screen.findByRole('dialog')
          for (const key of ['local', 'catchUp', 'autoHint']) {
            expect(dialog).not.toHaveTextContent(
              i18n.t('chat:scheduled.' + key)
            )
          }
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

it.each([
  ['Morning briefing', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']],
  ['Weekly project review', ['Fri']],
] as const)(
  'opens %s as an editable draft without saving',
  async (title, days) => {
    await page.viewport(1024, 800)
    useSchedules.setState({ loaded: true, tasks: [], receipts: {} })
    vi.mocked(schedules).mockClear()
    render(withTranslations(<ScheduledPage />))
    await settle()
    expectNoHorizontalOverflow(screen.getByRole('main'))
    expect(screen.queryByRole('searchbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(title) }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      await settle(dialog)
    })
    expectNoHorizontalOverflow(dialog)
    expect(within(dialog).getByLabelText('Task name')).toHaveValue(title)
    expect(within(dialog).getByLabelText('Time')).toHaveValue('09:00')
    expect(within(dialog).getByLabelText('Interval')).toHaveValue(1)
    const week = within(dialog).getByRole('group', { name: 'Days of the week' })
    expect(
      within(week)
        .getAllByRole('button', { pressed: true })
        .map((button) => button.textContent)
    ).toEqual(days)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await act(async () => {
      await settle()
    })
    expect(schedules).not.toHaveBeenCalled()
  }
)

it('keeps task actions accessible when the list stacks and the filter changes', async () => {
  await page.viewport(540, 720)
  setTheme('dark')
  setFontSize('20px')
  const active = {
    id: 'active',
    revision: 1,
    next: Date.now(),
    draft,
    runs: [],
    paused: false,
  }
  const paused = {
    ...active,
    id: 'paused',
    next: null,
    paused: true,
    draft: { ...draft, title: 'Weekly review' },
  }
  useSchedules.setState({ loaded: true, tasks: [active, paused] })
  render(withTranslations(<ScheduledPage />))
  await settle()
  const main = screen.getByRole('main')
  expectNoHorizontalOverflow(main)
  const actions = screen.getAllByRole('button', { name: 'Task actions' })
  expect(actions[0].getBoundingClientRect().left).toBeCloseTo(
    actions[1].getBoundingClientRect().left
  )
  fireEvent.keyDown(screen.getByRole('button', { name: /Filter tasks/ }), {
    key: 'Enter',
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Paused' }))
  await act(async () => {
    await settle()
  })
  expect(screen.queryByText(draft.title)).toBeNull()
  expect(screen.getByText('Weekly review')).toBeVisible()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'not present' },
  })
  expect(screen.getByText('No matching tasks')).toBeVisible()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  fireEvent.click(screen.getByText('Weekly review'))
  const details = await screen.findByRole('dialog')
  await act(async () => {
    await settle(details)
  })
  expectNoHorizontalOverflow(details)
  expect(within(details).getByRole('button', { name: 'Run now' })).toBeVisible()
})

it.each([
  ['13px', 'light'],
  ['20px', 'dark'],
] as const)(
  'opens advanced settings in view from a paused task at %s in %s mode',
  async (size, theme) => {
    await page.viewport(1024, 720)
    setFontSize(size)
    setTheme(theme)
    const task = {
      id: 'paused',
      revision: 3,
      next: null,
      draft,
      paused: true,
      runs: [],
    }
    useSchedules.setState({ loaded: true, tasks: [task] })
    vi.mocked(schedules).mockClear()
    render(withTranslations(<ScheduledPage />))
    fireEvent.click(screen.getByText(draft.title))
    const details = await screen.findByRole('dialog')
    await act(async () => {
      await settle(details)
    })
    expectNoHorizontalOverflow(details)
    const name = 'Advanced settings'
    fireEvent.click(within(details).getByRole('button', { name }))
    const heading = await screen.findByRole('button', { name, expanded: true })
    const editor = screen.getByRole('dialog')
    await act(async () => {
      await settle(editor)
    })
    expectNoHorizontalOverflow(editor)
    expect(heading).toHaveFocus()
    const body = heading.parentElement!.getBoundingClientRect()
    expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      body.top - 1
    )
    expect(
      within(editor).getByText('Model').getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(body.bottom)
    expect(within(editor).getByLabelText('Task name')).toHaveValue(draft.title)
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeVisible()
    expect(schedules).not.toHaveBeenCalled()
  }
)

it('fits translated task controls and the time zone menu at Extra Large', async () => {
  await page.viewport(1024, 720)
  setFontSize('20px')
  await i18n.changeLanguage('ru')
  try {
    useSchedules.setState({ loaded: true, tasks: [] })
    render(withTranslations(<ScheduledView />))
    await settle()
    expectNoHorizontalOverflow(screen.getByRole('main'))
    fireEvent.click(
      screen.getByRole('button', { name: /Обзор проекта за неделю/ })
    )
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      await settle(dialog)
    })
    expectNoHorizontalOverflow(dialog)
    const save = within(dialog).getByRole('button', { name: 'Запланировать' })
    expect(save.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      dialog.getBoundingClientRect().bottom
    )
    fireEvent.keyDown(
      within(dialog).getByRole('button', { name: 'Часовой пояс' }),
      { key: 'Enter' }
    )
    const menu = await screen.findByRole('menu')
    await act(async () => {
      await settle(menu)
    })
    expectNoHorizontalOverflow(menu)
    expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight)
    expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(720)
  } finally {
    await i18n.changeLanguage('en')
  }
})
