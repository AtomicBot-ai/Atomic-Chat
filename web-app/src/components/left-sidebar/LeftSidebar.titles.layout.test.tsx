import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CSSProperties } from 'react'

import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useChatMode } from '@/lib/pi/navigation'
import { setAgentInputStatus } from '@/stores/agent-input-status'
import { useThreads } from '@/hooks/useThreads'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import {
  MIN_PAGE_WIDTH,
  NAVIGATION_RAIL_WIDTH,
  WINDOW_TITLEBAR_HEIGHT,
} from '@/lib/navigation'
import type { ThreadFolder } from '@/services/projects/types'
import {
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectOneLine,
  expectSameHeight,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { checkCloneReady } from '@/services/pi-agent/tauri'
import { LeftSidebar } from '.'

vi.mock('@/services/pi-agent/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/pi-agent/tauri')>()),
  checkCloneReady: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params: _params,
    search: _search,
    hash: _hash,
    ...props
  }: {
    children: React.ReactNode
    to: string
    params?: unknown
    search?: unknown
    hash?: string
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useLocation: () => ({ pathname: '/', search: {} }),
  useRouterState: () => ({ pathname: '/', search: {} }),
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}))

const folders = vi.hoisted<ThreadFolder[]>(() => [])
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ opener: () => ({ open: vi.fn() }) }),
  getServiceHub: () => ({
    projects: () => ({ getProjects: async () => folders }),
  }),
}))

vi.mock('@/hooks/useLocalApiServerControl', () => ({
  useLocalApiServerControl: () => ({
    status: 'stopped',
    isRunning: false,
    isBusy: false,
    start: vi.fn(),
    stop: vi.fn(),
    toggle: vi.fn(),
  }),
}))

vi.mock('@/lib/integration-agent-detection', () => ({
  detectIntegrationAgentsOnce: () => {},
}))

vi.mock('@/containers/dialogs/AddProjectDialog', () => ({
  default: () => null,
}))
vi.mock('@/containers/dialogs/SearchDialog', () => ({
  SearchDialog: () => null,
}))

const RAIL = NAVIGATION_RAIL_WIDTH
const now = Math.floor(Date.now() / 1000)
const HOUR = 3600
const DAY = 24 * HOUR

// The audit's case: two pairs of chats whose titles only part after the
// width the sidebar shows, beside chats whose titles are their own.
const THREADS: Thread[] = [
  {
    id: 'blank-1',
    title: 'generate a blank html page with a header and footer',
    updated: now - 60,
  },
  {
    id: 'blank-2',
    title: 'generate a blank page for my landing site',
    updated: now - 26 * HOUR,
  },
  {
    id: 'html-1',
    title: 'build me a html calculator with history',
    updated: now - 2 * HOUR,
  },
  {
    id: 'html-2',
    title: 'build me a html snake game',
    updated: now - 40 * DAY,
  },
  {
    id: 'long',
    title: 'Explain quantum entanglement simply, with one everyday analogy',
    updated: now - 3 * HOUR,
  },
  { id: 'short', title: 'Hi', updated: now - 4 * HOUR },
  {
    id: 'pinned',
    title: 'Weekly report summary',
    updated: now - 5 * HOUR,
    isFavorite: true,
  },
]

const PROJECTS: ThreadFolder[] = [
  {
    id: 'research-2026',
    name: 'Client research and interviews 2026',
    updated_at: Date.now() - DAY * 1000,
  },
  {
    id: 'research-2025',
    name: 'Client research and interviews 2025',
    updated_at: Date.now() - 300 * DAY * 1000,
  },
  { id: 'misc', name: 'Misc', updated_at: Date.now() },
]

/** A sidebar widened past the default, where a colliding row shows its date. */
const WIDE_SIDEBAR = '20rem'

function Shell({ sidebarWidth }: { sidebarWidth?: string }) {
  return withTranslations(
    <SidebarProvider
      className="app-shell"
      style={
        {
          '--navigation-rail-width': `${RAIL}px`,
          '--window-titlebar-height': `${WINDOW_TITLEBAR_HEIGHT}px`,
        } as CSSProperties
      }
      insetOffset={RAIL}
      minInsetWidth={MIN_PAGE_WIDTH}
      defaultWidth={sidebarWidth}
    >
      <LeftSidebar />
      <SidebarInset>
        <div className="h-svh" />
      </SidebarInset>
    </SidebarProvider>
  )
}

const rowFor = (title: string) =>
  screen
    .getByText(title, { selector: '[data-row-name]' })
    .closest('a') as HTMLAnchorElement
const contextOf = (row: HTMLElement) => row.querySelector('time')

beforeEach(() => {
  folders.splice(0, folders.length, ...PROJECTS)
  useThreads.getState().setThreads(THREADS)
  useThreadManagementStore.setState({ folders: PROJECTS })
})

describe.each(['light', 'dark'] as const)(
  'chat and project rows in %s theme',
  (theme) => {
    it.each(
      [1024, 1280].flatMap((width) =>
        ['16px', XL_FONT_SIZE].map((fontSize) => ({ width, fontSize }))
      )
    )(
      'tell colliding names apart in a wide sidebar at $width px / $fontSize',
      async ({ width, fontSize }) => {
        await page.viewport(width, 800)
        setTheme(theme)
        setFontSize(fontSize)
        render(<Shell sidebarWidth={WIDE_SIDEBAR} />)
        await settle()
        if (width === 1024) {
          // No room to dock at 1024 px: open the sidebar over the page.
          fireEvent.click(
            screen.getByRole('button', { name: 'Toggle sidebar' })
          )
          await settle()
        }

        const colliding = [
          ['blank-1', 'blank-2'],
          ['html-1', 'html-2'],
        ].map((pair) =>
          pair.map((id) => rowFor(THREADS.find((t) => t.id === id)!.title))
        )
        for (const [a, b] of colliding) {
          const contextA = contextOf(a)
          const contextB = contextOf(b)
          expect(contextA, a.textContent ?? '').not.toBeNull()
          expect(contextB, b.textContent ?? '').not.toBeNull()
          // The context is what tells the pair apart.
          expect(contextA!.textContent).not.toBe(contextB!.textContent)
          for (const context of [contextA!, contextB!]) {
            expect(context.getBoundingClientRect().width).toBeGreaterThan(0)
            expectOneLine(context)
            // Focus reveals the action column beside the date.
            await act(async () => context.closest('a')!.focus())
            await settle()
            const row = context.closest('a')!.getBoundingClientRect()
            expect(context.getBoundingClientRect().right).toBeLessThanOrEqual(
              row.right - 56 + 1
            )
          }
        }

        // Names of their own carry nothing extra.
        for (const title of [
          THREADS[4].title,
          'Hi',
          'Weekly report summary',
          'Misc',
        ]) {
          expect(contextOf(rowFor(title)), title).toBeNull()
        }

        // Projects whose names collide get the same context.
        const projects = PROJECTS.slice(0, 2).map((p) => rowFor(p.name))
        for (const project of projects) {
          expect(contextOf(project), project.textContent ?? '').not.toBeNull()
          expectOneLine(contextOf(project)!)
          const [menu, compose] = project.parentElement!.querySelectorAll(
            '[data-sidebar="menu-action"]'
          )
          await act(async () => project.focus())
          await settle()
          const grip = project.parentElement!.querySelector('button')!
          expect(
            contextOf(project)!.getBoundingClientRect().right
          ).toBeLessThanOrEqual(grip.getBoundingClientRect().left)
          expect(grip.getBoundingClientRect().right).toBeLessThanOrEqual(
            menu.getBoundingClientRect().left
          )
          expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(
            compose.getBoundingClientRect().left
          )
          expect(compose.getBoundingClientRect().right).toBeLessThanOrEqual(
            project.getBoundingClientRect().right
          )
        }

        const iconSize = (button: Element) =>
          button.querySelector('svg')!.getBoundingClientRect().width
        const compose = projects[0].parentElement!.querySelectorAll(
          '[data-sidebar="menu-action"]'
        )[1]
        const composeSize = iconSize(compose)
        for (const name of ['Pin chat', 'Unpin chat']) {
          const pin = screen.getAllByRole('button', { name })[0]
          expect(iconSize(pin)).toBe(composeSize)
          expect(pin.getBoundingClientRect().width).toBeGreaterThan(composeSize)
        }
        // Every row keeps one height and every name one line.
        const rows = [
          ...THREADS.map((t) => rowFor(t.title)),
          ...PROJECTS.map((p) => rowFor(p.name)),
        ]
        expectSameHeight(rows)
        for (const row of rows) {
          expectOneLine(row.querySelector('.truncate') as HTMLElement)
        }
        const content = document.querySelector(
          '[data-sidebar="content"]'
        ) as HTMLElement
        for (const live of content.querySelectorAll<HTMLElement>(
          '[role="status"][aria-live]'
        )) {
          live.style.display = 'none'
        }
        expectNoHorizontalOverflow(content)
      }
    )
  }
)

describe('a sidebar at its default width', () => {
  it.each(['16px', XL_FONT_SIZE])(
    'leaves a colliding row its whole width and the date to the tooltip (%s)',
    async (fontSize) => {
      await page.viewport(1280, 800)
      setFontSize(fontSize)
      render(<Shell />)
      await settle()

      const row = rowFor(THREADS.find((t) => t.id === 'blank-1')!.title)
      const context = contextOf(row)
      expect(context).not.toBeNull()
      expect(getComputedStyle(context!).display).toBe('none')

      await act(async () => row.focus())
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Last activity:'
      )
    }
  )
})

describe('full names', () => {
  it.each(['16px', XL_FONT_SIZE])(
    'show on keyboard focus when a row cuts the name short (%s)',
    async (fontSize) => {
      await page.viewport(1280, 800)
      setFontSize(fontSize)
      render(<Shell />)
      await settle()

      const long = rowFor(THREADS[4].title)
      await act(async () => long.focus())
      const tooltip = await screen.findByRole('tooltip')
      expect(tooltip).toHaveTextContent(THREADS[4].title)
      expect(tooltip).toHaveTextContent('Last activity:')
      await settle()
      // The bubble wraps a long name inside the window.
      const bubble = document.querySelector(
        '[data-slot="tooltip-content"]'
      ) as HTMLElement
      expect(bubble.getBoundingClientRect().right).toBeLessThanOrEqual(1280)

      // A project's long name too.
      await act(async () => rowFor(PROJECTS[0].name).focus())
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        PROJECTS[0].name
      )
    }
  )

  it('stay out of the way of names shown in full', async () => {
    await page.viewport(1280, 800)
    render(<Shell />)
    await settle()

    await act(async () => rowFor('Hi').focus())
    await settle()
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

it('uses the action space for a pending badge until the row is hovered or focused', async () => {
  await page.viewport(1280, 800)
  setFontSize(XL_FONT_SIZE)
  const task = { ...THREADS[0], metadata: { kind: 'agent' as const } }
  useThreads.getState().setThreads([task])
  useChatMode.setState({ mode: 'agent' })
  setAgentInputStatus(task.id, { kind: 'waiting' })
  try {
    render(<Shell />)
    const row = rowFor(task.title)
    // The pin and menu animate alongside the link, outside its subtree.
    const item = row.parentElement!
    const badge = screen.getByText('Needs input')
    await settle(item)
    expect(row.contains(badge)).toBe(true)
    expectOneLine(badge)
    const bounds = row.getBoundingClientRect()
    const title = row.querySelector('[data-row-name]')!
    const pin = item.querySelector<HTMLElement>(
      '[data-sidebar="menu-action"]'
    )!
    const inset = parseFloat(getComputedStyle(row).paddingLeft)
    expect(
      bounds.right - badge.getBoundingClientRect().right
    ).toBeLessThanOrEqual(inset + 1)
    expect(title.getBoundingClientRect().width).toBeGreaterThan(0)

    const expectActions = () => {
      expect(getComputedStyle(pin).opacity).toBe('1')
      expect(badge.getBoundingClientRect().width).toBeLessThanOrEqual(1)
      expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(
        pin.getBoundingClientRect().left
      )
      expect(row.getBoundingClientRect().height).toBe(bounds.height)
    }
    await userEvent.hover(row)
    await settle(item)
    expectActions()
    await userEvent.unhover(row)
    await settle(item)
    expect(badge.getBoundingClientRect().width).toBeGreaterThan(1)
    await act(async () => pin.focus())
    await settle(item)
    expectActions()
  } finally {
    act(() => {
      setAgentInputStatus(task.id)
      useChatMode.setState({ mode: 'chat' })
    })
  }
})

it('keeps Clone task and Rename in place from the first frame of the task menu', async () => {
  await page.viewport(1280, 800)
  const task = { ...THREADS[0], metadata: { kind: 'agent' as const } }
  useThreads.getState().setThreads([task])
  useChatMode.setState({ mode: 'agent' })
  const { promise, resolve } = Promise.withResolvers<void>()
  vi.mocked(checkCloneReady).mockReturnValueOnce(promise)
  try {
    render(<Shell />)
    const more = within(rowFor(task.title).closest('li')!).getByRole('button', {
      name: 'More',
    })
    fireEvent.pointerDown(more, {
      button: 0,
      pointerType: 'mouse',
      ctrlKey: false,
    })
    const menu = screen.getByRole('menu')
    const clone = () =>
      within(menu).getByRole('menuitem', { name: 'Clone task' })
    expect(clone()).toHaveAttribute('aria-disabled', 'true')
    // Layout offsets exclude the menu's opening scale animation.
    const rename = within(menu).getByRole('menuitem', { name: 'Rename' })
    const cloneTop = clone().offsetTop
    const renameTop = rename.offsetTop
    expect(renameTop).toBeGreaterThan(cloneTop)

    await waitFor(() => expect(checkCloneReady).toHaveBeenCalledWith(task.id))
    await act(async () => resolve())
    await waitFor(() =>
      expect(clone()).not.toHaveAttribute('aria-disabled', 'true')
    )
    expect(clone().offsetTop).toBe(cloneTop)
    expect(rename.offsetTop).toBe(renameTop)
  } finally {
    resolve()
    act(() => useChatMode.setState({ mode: 'chat' }))
  }
})

it('opens project chats by name and closes them by icon', async () => {
  await page.viewport(1024, 800)
  useThreads
    .getState()
    .setThreads([{ ...THREADS[0], metadata: { project: PROJECTS[2] } }])
  render(<Shell />)
  const folder = await screen.findByRole('button', { name: 'Misc' })
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Toggle sidebar' }))
  await settle()
  const label = folder.querySelector<HTMLElement>('[data-row-name]')!
  const icon = folder.querySelector<HTMLElement>('.sidebar-project-icon')!
  expect(icon.getBoundingClientRect().right).toBeLessThanOrEqual(
    label.getBoundingClientRect().left
  )
  await userEvent.click(label)
  await screen.findByText(THREADS[0].title)
  expect(folder).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(icon)
  expect(folder).toHaveAttribute('aria-expanded', 'false')
  const list = document.getElementById(folder.getAttribute('aria-controls')!)!
  expect(list.inert).toBe(true)
  await settle()
  expect(list.getBoundingClientRect().height).toBe(0)
})

it.each(['Projects', 'Recents'])(
  'folds %s without leaving hidden links focusable',
  async (name) => {
    await page.viewport(1280, 800)
    render(<Shell />)
    await settle()
    const trigger = screen.getByRole('button', { name })
    const list = document.getElementById(
      trigger.getAttribute('aria-controls')!
    )!
    const height = list.getBoundingClientRect().height
    expect(height).toBeGreaterThan(0)
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    expect(list.inert).toBe(true)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(list.getAnimations().length).toBeGreaterThan(0)
    await settle()
    expect(list.getBoundingClientRect().height).toBe(0)
    fireEvent.click(trigger)
    await settle()
    expect(list.inert).toBe(false)
    expect(list.getBoundingClientRect().height).toBe(height)
  }
)
