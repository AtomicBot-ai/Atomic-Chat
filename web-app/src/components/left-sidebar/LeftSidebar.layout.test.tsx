import { act, fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CSSProperties } from 'react'

import ConversationHeader from '@/components/ConversationHeader'
import { ConversationTabs } from '@/containers/ConversationTabs'
import { useThreads } from '@/hooks/useThreads'
import { useConversationLayout } from '@/stores/conversation-layout-store'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useChatMode } from '@/lib/pi/navigation'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import {
  MIN_PAGE_WIDTH,
  NAVIGATION_RAIL_WIDTH,
  WINDOW_TITLEBAR_HEIGHT,
} from '@/lib/navigation'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectOneLine,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { LeftSidebar } from '.'

const platform = vi.hoisted(() => ({ name: 'linux' }))

vi.mock('@/constants/integrations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/constants/integrations')>()),
  currentDesktopPlatform: () => platform.name,
}))

const location = vi.hoisted(() => ({
  pathname: '/',
  search: {} as Record<string, unknown>,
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
  useLocation: () => location,
  useRouterState: () => location,
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}))

const resourceHub = vi.hoisted(() => {
  const modelId = 'AtomicChat/' + 'LongModelName'.repeat(7) + '-Q4_K_M'
  const hardware = {
    getSystemUsage: async () => ({
      used_memory: 96358,
      total_memory: 131072,
      cpu: 100,
    }),
    getModelProcessMemory: async () => [
      { modelId, providerName: 'mlx', bytes: 13.5 * 1024 ** 3, shared: true },
    ],
  }
  const models = { getActiveModels: vi.fn(async () => [modelId, 'second']) }
  return {
    modelId,
    models,
    hub: {
      opener: () => ({ open: vi.fn() }),
      hardware: () => hardware,
      models: () => models,
    },
  }
})

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => resourceHub.hub,
  getServiceHub: () => ({
    projects: () => ({ getProjects: async () => [] }),
    account: () => ({
      status: async () => ({ signedIn: false, user: null }),
      onChanged: async () => () => {},
    }),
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

// The Server panel and every gated row show, as in the desktop build.
vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    PlatformFeatures: new Proxy(actual.PlatformFeatures, {
      get: () => true,
    }),
  }
})

const TITLEBAR = WINDOW_TITLEBAR_HEIGHT
const RAIL = NAVIGATION_RAIL_WIDTH
/** The sidebar's minimum width (14.5rem). */
const MIN_SIDEBAR = 232

function Shell({ children }: { children?: React.ReactNode }) {
  return withTranslations(
    <SidebarProvider
      className="app-shell"
      style={
        {
          '--navigation-rail-width': `${RAIL}px`,
          '--window-titlebar-height': `${TITLEBAR}px`,
        } as CSSProperties
      }
      insetOffset={RAIL}
      minInsetWidth={MIN_PAGE_WIDTH}
    >
      <LeftSidebar />
      <SidebarInset>
        <div className="h-svh" data-testid="page">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

const SECTIONS = [
  { name: 'Workspace', pathname: '/' },
  { name: 'Server', pathname: '/api/' },
  { name: 'Models Hub', pathname: '/hub/' },
  { name: 'Settings', pathname: '/settings/general' },
]

beforeEach(() => {
  platform.name = 'linux'
  location.search = {}
  // The worst-case model id the Server panel has to fit.
  useLocalApiServer.setState({
    defaultModelLocalApiServer: {
      model: 'unsloth/' + 'VeryLongModelName'.repeat(6) + '-Q4_K_M',
      provider: 'llamacpp-upstream',
    },
  })
})

it('aligns the macOS toolbar below the native controls and keeps the drag region', async () => {
  platform.name = 'macos'
  location.pathname = '/'
  await page.viewport(1280, 800)
  render(<Shell />)
  await settle()

  const toggle = screen.getByRole('button', { name: 'Toggle sidebar' })
  const titlebar = toggle.closest('[data-window-titlebar]')!
  expect(titlebar).toHaveAttribute('data-tauri-drag-region')
  expect(titlebar.getBoundingClientRect()).toMatchObject({
    left: RAIL,
    top: 0,
    width: 1280 - RAIL,
    height: 48,
  })
  const box = () => toggle.getBoundingClientRect()
  expect(box()).toMatchObject({ left: RAIL + 10, top: 8 })
  expect(screen.getByTestId('rail-chat').getBoundingClientRect().top).toBe(6)
  fireEvent.click(toggle)
  await settle()
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(box()).toMatchObject({ left: RAIL + 10, top: 8 })
})

describe.each(['light', 'dark'] as const)(
  'navigation shell in %s theme',
  (theme) => {
    it.each(
      SECTIONS.flatMap((section) =>
        [1024, 1280].flatMap((width) =>
          [DEFAULT_FONT_SIZE, XL_FONT_SIZE].map((fontSize) => ({
            ...section,
            width,
            fontSize,
          }))
        )
      )
    )(
      '$name fits at $width px / $fontSize',
      async ({ pathname, width, fontSize }) => {
        await page.viewport(width, 800)
        setTheme(theme)
        setFontSize(fontSize)
        location.pathname = pathname
        render(<Shell />)
        await settle()
        // At 1024 px there is no room to dock the sidebar beside the page, so
        // it starts folded and the toggle opens it over the page.
        const overlay = width < RAIL + MIN_SIDEBAR + MIN_PAGE_WIDTH
        if (overlay) {
          fireEvent.click(
            screen.getByRole('button', { name: 'Toggle sidebar' })
          )
          await settle()
        }

        // The first rail button and window controls share a horizontal axis.
        const titlebar = screen
          .getByRole('button', { name: 'Toggle sidebar' })
          .closest('.fixed') as HTMLElement
        expect(titlebar.getBoundingClientRect()).toMatchObject({
          top: 0,
          left: RAIL,
          height: TITLEBAR,
          width: width - RAIL,
        })

        const rail = screen.getByRole('navigation', {
          name: 'Primary navigation',
        })
        const railBox = rail.getBoundingClientRect()
        expect(railBox.top).toBe(0)
        expect(railBox.width).toBe(RAIL)
        expect(railBox.bottom).toBe(800)

        for (const [index, section] of [
          'chat',
          'agent',
          'server',
          'models',
        ].entries()) {
          const link = screen.getByTestId(`rail-${section}`)
          expect(
            link.querySelector('svg')!.getBoundingClientRect()
          ).toMatchObject({
            width: 18,
            height: 18,
          })
          expect(link.getBoundingClientRect()).toMatchObject({
            left: 10,
            top: 6 + 36 * index,
            width: 32,
            height: 32,
          })
        }
        if (pathname === '/') {
          const controls = titlebar.querySelectorAll('button')
          expect(controls).toHaveLength(2)
          expect(controls[0].getBoundingClientRect()).toMatchObject({
            left: RAIL + 10,
            top: 8,
            width: 32,
            height: 32,
          })
          expect(controls[1].getBoundingClientRect()).toMatchObject({
            left: RAIL + 48,
            top: 8,
            width: 32,
            height: 32,
          })
          const logo = screen.getByRole('img', { name: 'Atomic Chat' })
          const brandBox = logo.getBoundingClientRect()
          expect(brandBox.width).toBe(142)
          expect(brandBox.left).toBe(RAIL + 16)
          expect(brandBox.top + brandBox.height / 2).toBeCloseTo(64, 1)
          const actions = document.querySelectorAll(
            '[data-workspace-actions] [data-sidebar="menu-button"]'
          )
          expect(actions.length).toBeGreaterThan(1)
          for (const [index, action] of actions.entries()) {
            const icon = action.querySelector('svg')!.getBoundingClientRect()
            expect(icon.left + icon.width / 2).toBe(RAIL + 25)
            expect(
              action.querySelector('span')!.getBoundingClientRect().left
            ).toBe(RAIL + 42)
            expect(action.getBoundingClientRect()).toMatchObject({
              top: 92 + index * 36,
              height: 34,
            })
          }
        }

        // The floating panel starts after the rail, under the title bar.
        const panel = document.querySelector(
          '[data-sidebar="sidebar"]'
        ) as HTMLElement
        const container = panel.parentElement!.getBoundingClientRect()
        expect(container.left).toBe(RAIL)
        expect(container.top).toBe(TITLEBAR)
        expect(Math.round(container.bottom)).toBe(800)

        // The page fills the rest, its h-svh mapped below the title bar; under
        // the overlay it keeps the whole window beside the rail.
        const pageBox = screen.getByTestId('page').getBoundingClientRect()
        expect(pageBox.top).toBe(TITLEBAR)
        expect(Math.round(pageBox.left)).toBe(
          overlay ? RAIL : Math.round(container.right)
        )
        expect(Math.round(pageBox.right)).toBe(width)
        expect(pageBox.bottom).toBe(800)
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width)

        // dnd-kit's screen-reader live region is a 1 px box pulled to -1 px by
        // design; it is never painted, so it is not part of the layout.
        for (const live of panel.querySelectorAll<HTMLElement>(
          '[role="status"][aria-live]'
        )) {
          live.style.display = 'none'
        }
        // The resize handle straddles the panel's edge on purpose, so the
        // panel's own regions are what must not spill.
        for (const region of panel.querySelectorAll<HTMLElement>(
          '[data-sidebar="header"], [data-sidebar="content"]'
        )) {
          expectNoHorizontalOverflow(region)
        }
        // Each row's label stays on one line; long ones truncate.
        const labels = panel.querySelectorAll<HTMLElement>(
          '[data-sidebar="menu-button"] span.truncate, .settings-nav-row span.truncate'
        )
        expect(labels.length).toBeGreaterThan(0)
        for (const label of labels) {
          expectOneLine(label)
        }
      }
    )
  }
)

it('previews Agent from Chat and keeps the mode and route unchanged', async () => {
  location.pathname = '/'
  useChatMode.setState({ mode: 'chat' })
  await page.viewport(1024, 800)
  render(<Shell />)
  const agent = screen.getByTestId('rail-agent')
  const mouse = { pointerType: 'mouse', buttons: 0 }
  fireEvent.pointerOver(agent, mouse)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180))
  })
  await settle()
  expect(screen.getByText('New Task')).toBeVisible()
  expect(useChatMode.getState().mode).toBe('chat')
  expect(screen.getByTestId('rail-chat')).toHaveAttribute(
    'aria-current',
    'page'
  )
  expect(agent).not.toHaveAttribute('aria-current')
  fireEvent.pointerOver(screen.getByTestId('rail-chat'), mouse)
  expect(screen.getByText('New Chat')).toBeVisible()
  fireEvent.pointerDown(screen.getByTestId('page'))
  await settle()
  expect(document.querySelector('[data-sidebar-peek]')).toBeNull()
})

it('keeps Settings in the rail and leaves the Chat footer free for transfers', async () => {
  location.pathname = '/'
  await page.viewport(1280, 800)
  render(<Shell />)
  await settle()
  expect(screen.queryByTestId('sidebar-memory-status')).toBeNull()
  expect(screen.getByTestId('rail-settings').getBoundingClientRect().left).toBe((RAIL - 32) / 2)
})

it('pins transfer status next to RAM in Models Hub and moves both to the folded rail', async () => {
  location.pathname = '/hub/'
  await page.viewport(1280, 800)
  setFontSize(XL_FONT_SIZE)
  const store = useDownloadStore.getState()
  store.updateProgress('sample', 1, 'sample', 100, 100)
  try {
    render(<Shell />)
    await settle()
    const gear = screen.getByTestId('rail-settings')
    const status = screen.getByTestId('sidebar-transfer-status')
    expect(status).toHaveTextContent('100%')
    const ram = screen.getByTestId('sidebar-memory-status')
    expect(ram.querySelector('.resource-memory-short')).toBeVisible()
    expect(ram.getBoundingClientRect().right).toBeLessThan(
      status.getBoundingClientRect().left
    )
    expect(gear.getBoundingClientRect().right).toBeLessThan(ram.getBoundingClientRect().left)
    expect(status.getBoundingClientRect().top).toBe(ram.getBoundingClientRect().top)
    expect(status.getBoundingClientRect().right).toBeLessThan(
      screen.getByTestId('page').getBoundingClientRect().left
    )
    expectNoHorizontalOverflow(status.closest('[data-sidebar="footer"]')!)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle sidebar' }))
    await settle()
    expect(gear.getBoundingClientRect().right).toBeLessThan(RAIL)
    const ring = screen.getByTestId('sidebar-memory-status')
    expect(ring.getBoundingClientRect().right).toBeLessThan(RAIL)
    expect(ring).toHaveAttribute('data-memory-tone', 'normal')
    expect(ring).toHaveAttribute('aria-description', '94.1 / 128 GB')
    expect(
      screen.getByTestId('sidebar-transfer-status').getBoundingClientRect()
        .right
    ).toBeLessThan(RAIL)
  } finally {
    act(() => store.removeDownload('sample'))
  }
})

it('slides the selection behind the current section without moving its links', async () => {
  await page.viewport(1280, 800)
  location.pathname = '/'
  useChatMode.setState({ mode: 'chat' })
  const { rerender } = render(<Shell />)
  await settle()
  const indicator = document.querySelector<HTMLElement>(
    '.sidebar-section-indicator'
  )!
  const chat = screen.getByTestId('rail-chat')
  const models = screen.getByTestId('rail-models')
  const top = models.getBoundingClientRect().top
  expect(indicator.getBoundingClientRect().top).toBe(
    chat.getBoundingClientRect().top
  )
  location.pathname = '/hub/'
  rerender(<Shell />)
  expect(indicator.getAnimations().length).toBeGreaterThan(0)
  await settle()
  expect(indicator.getBoundingClientRect().top).toBe(top)
  expect(models.getBoundingClientRect().top).toBe(top)
})

describe.each(['light', 'dark'] as const)(
  'system resources in %s theme',
  (theme) => {
    it.each([DEFAULT_FONT_SIZE, XL_FONT_SIZE])(
      'fits the panel and folded rail at %s',
      async (size) => {
        location.pathname = '/hub/'
        setFontSize(size)
        setTheme(theme)
        const previous = useModelProvider.getState().providers
        useModelProvider.setState({
          providers: [
            {
              provider: 'mlx',
              models: [{ id: resourceHub.modelId }, { id: 'second' }],
            } as ModelProvider,
          ],
        })
        try {
          for (const width of [1280, 1024]) {
            await page.viewport(width, 620)
            const tree = render(<Shell />)
            await settle()
            const trigger = screen.getByTestId('sidebar-memory-status')
            if (width === 1280) {
              expect(
                trigger.querySelector('.resource-memory-full')
              ).toBeVisible()
              expectOneLine(
                trigger.querySelector<HTMLElement>('.resource-memory-full')!
              )
            }
            fireEvent.click(trigger)
            const panel = await screen.findByRole('dialog', {
              name: 'System resources',
            })
            await screen.findByText('Shared 13.5 GB')
            await settle()
            // The pointer extends 11 px outside the shell toward the rail.
            expectNoHorizontalOverflow(panel.firstElementChild as HTMLElement)
            expect(panel.getBoundingClientRect().right).toBeLessThanOrEqual(
              width
            )
            expect(
              panel
                .querySelector('.atomic-menu-callout-anchor')!
                .getBoundingClientRect().left
            ).toBeGreaterThanOrEqual(0)
            expect(panel.getBoundingClientRect().bottom).toBeLessThanOrEqual(
              620
            )
            expect(panel.querySelector('.atomic-menu-callout-frame')).toBeVisible()
            expect(panel).toHaveTextContent('100%')
            expect(
              panel.querySelector('[data-model-memory="mlx::second"]')
            ).toHaveTextContent('—')
            const actions = panel.querySelectorAll('.resource-model-unload')
            expect(actions).toHaveLength(2)
            expect(actions[0].getBoundingClientRect().width).toBe(28)
            expect(actions[0].getBoundingClientRect().right).toBe(
              actions[1].getBoundingClientRect().right
            )
            tree.unmount()
          }
        } finally {
          act(() => useModelProvider.setState({ providers: previous }))
        }
      }
    )
  }
)

it.each([
  { mode: 'chat', width: 1280, size: DEFAULT_FONT_SIZE, draft: false },
  { mode: 'agent', width: 1280, size: XL_FONT_SIZE, draft: false },
  { mode: 'chat', width: 1024, size: XL_FONT_SIZE, draft: true },
  { mode: 'agent', width: 1024, size: DEFAULT_FONT_SIZE, draft: true },
] as const)(
  'keeps $mode tabs inside the conversation below Search at $width px',
  async ({ mode, width, size, draft }) => {
    platform.name = 'macos'
    location.pathname = mode === 'agent' ? '/agent/' : '/'
    await page.viewport(width, 800)
    setFontSize(size)
    const ids = ['one', 'two', 'three']
    const threadId = draft ? undefined : ids[0]
    useThreads.getState().setThreads(
      ids.map(
        (id) =>
          ({
            id,
            title: 'Review the project files and notes ' + id,
            metadata: mode === 'agent' ? { kind: 'agent' } : {},
          }) as Thread
      )
    )
    useConversationLayout.setState({ ids, split: null })
    render(
      <Shell>
        <div className={draft ? 'chat-home' : 'chat-thread'}>
          <ConversationHeader mode={mode} threadId={threadId}>
            <ConversationTabs mode={mode} threadId={threadId} />
          </ConversationHeader>
        </div>
      </Shell>
    )
    await settle()
    const main = screen.getByTestId('page')
    const tabs = screen.getByRole('navigation', { name: 'Open chats' })
    const toolbar = screen.getByRole('button', { name: 'Toggle sidebar' })
    const checkPosition = () => {
      expect(main).toContainElement(tabs)
      const header = main
        .querySelector('[data-page-header]')!
        .getBoundingClientRect()
      const first = tabs.querySelector('.chat-tab')!.getBoundingClientRect()
      expect(header.top).toBe(TITLEBAR)
      expect(first.top).toBe(TITLEBAR + 8)
      expect(first.height).toBe(32)
      expect(first.bottom).toBeLessThan(header.bottom)
      expect(first.left).toBe(main.getBoundingClientRect().left + 16)
      expect(
        tabs.querySelector('.chat-tabs-new')!.getBoundingClientRect().right
      ).toBeLessThanOrEqual(header.right)
    }
    checkPosition()
    if (width === 1280) {
      expect(main.getBoundingClientRect().left).toBeGreaterThan(RAIL + 200)
      fireEvent.click(toolbar)
      await settle()
      checkPosition()
      expect(main.getBoundingClientRect().left).toBe(RAIL)
    }
  }
)
