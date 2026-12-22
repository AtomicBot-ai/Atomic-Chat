import { act, render, screen, waitFor } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import type { CSSProperties } from 'react'
import { expect, it, vi } from 'vitest'
import { WindowTitlebar } from '@/components/left-sidebar/WindowTitlebar'
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { NAVIGATION_RAIL_WIDTH, WINDOW_TITLEBAR_HEIGHT } from '@/lib/navigation'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import { AgentWorkspaceLayout } from './AgentWorkspaceLayout'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

function renderWorkspace(files: boolean) {
  render(
    withTranslations(
      <SidebarProvider
        className="app-shell"
        style={
          {
            '--navigation-rail-width': NAVIGATION_RAIL_WIDTH + 'px',
            '--window-titlebar-height': WINDOW_TITLEBAR_HEIGHT + 'px',
          } as CSSProperties
        }
      >
        <nav
          className="navigation-rail"
          style={{ width: NAVIGATION_RAIL_WIDTH }}
        />
        <WindowTitlebar section="chat" onSearch={vi.fn()} />
        <SidebarInset>
          <AgentWorkspaceLayout
            piAgent={files}
            resources={{
              results: [
                { id: 'demo', kind: 'code', name: 'demo.js', code: '42' },
              ],
              inputs: [],
            }}
            threadId="task"
            workspace={{ externalRoots: [] }}
            onAddExternal={vi.fn()}
            refreshKey={0}
          >
            <div className="chat-thread flex-1" data-testid="conversation" />
          </AgentWorkspaceLayout>
        </SidebarInset>
      </SidebarProvider>
    )
  )
}

it.each([true, false])(
  'keeps the results toggle in the toolbar with files available: %s',
  async (files) => {
    await page.viewport(1280, 800)
    seedServiceHub()
    renderWorkspace(files)
    await act(settle)
    const left = screen.getByRole('button', { name: 'Toggle sidebar' })
    const toggle = screen.getByRole('button', { name: 'Open results' })
    const rect = toggle.getBoundingClientRect()
    expect(rect.top).toBe(left.getBoundingClientRect().top)
    expect(rect.width).toBe(left.getBoundingClientRect().width)
    expect(toggle).not.toHaveAttribute('title')
    expect(rect.right).toBe(
      files
        ? screen
            .getByRole('button', { name: 'Open files sidebar' })
            .getBoundingClientRect().left - 6
        : 1268
    )
    const chat = screen.getByTestId('conversation')
    const before = chat.clientWidth
    const center = chat.getBoundingClientRect().left + before / 2
    act(() => toggle.click())
    const start = chat.getBoundingClientRect()
    expect(start.left + start.width / 2).toBeCloseTo(center, 0)
    await act(settle)
    const panel = screen.getByRole('complementary', { name: 'Results' })
    expect(panel).toHaveFocus()
    const size = panel.getBoundingClientRect().width
    expect(size).toBeCloseTo(before * 0.32, 0)
    expect(screen.getByRole('button', { name: 'Close results' })).toBe(toggle)
    expect(toggle.getBoundingClientRect().right).toBe(rect.right)
    act(() => toggle.click())
    expect(panel.getBoundingClientRect().width).toBeCloseTo(size, 0)
    expect(panel.closest('[inert]')).not.toBeNull()
    act(() => toggle.click())
    await act(settle)
    expect(screen.getByRole('complementary', { name: 'Results' })).toBeVisible()
    await act(async () => {
      await userEvent.keyboard('{Escape}')
    })
    await act(settle)
    await waitFor(() => expect(toggle).toHaveFocus())
    expect(chat.clientWidth).toBe(before)
    if (files) {
      const fileToggle = screen.getByRole('button', {
        name: 'Open files sidebar',
      })
      await act(async () => {
        await userEvent.click(fileToggle)
      })
      await act(async () => {
        await userEvent.click(toggle)
      })
      expect(screen.getAllByRole('complementary')).toHaveLength(1)
      expect(fileToggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await act(async () => {
        await userEvent.click(toggle)
      })
    }
  }
)

it('opens results at the final position when Reduce Motion is enabled', async () => {
  await page.viewport(1280, 800)
  seedServiceHub()
  const original = useInterfaceSettings.getState().reduceMotion
  useInterfaceSettings.setState({ reduceMotion: true })
  try {
    renderWorkspace(false)
    await act(settle)
    const chat = screen.getByTestId('conversation')
    const left = chat.getBoundingClientRect().left
    act(() => screen.getByRole('button', { name: 'Open results' }).click())
    const results = screen.getByRole('complementary', { name: 'Results' })
    expect(chat.getBoundingClientRect().left).toBe(left)
    expect(results.getBoundingClientRect().left).toBeCloseTo(
      chat.getBoundingClientRect().right,
      0
    )
    act(() => screen.getByRole('button', { name: 'Close results' }).click())
    await act(settle)
  } finally {
    act(() => useInterfaceSettings.setState({ reduceMotion: original }))
  }
})

it.each([
  [1280, 'dark', DEFAULT_FONT_SIZE],
  [1280, 'light', XL_FONT_SIZE],
  [1024, 'dark', XL_FONT_SIZE],
  [1024, 'light', DEFAULT_FONT_SIZE],
] as const)(
  'keeps the files toggle in the window toolbar at %i px in %s mode',
  async (width, theme, fontSize) => {
    await page.viewport(width, 800)
    seedServiceHub()
    setTheme(theme)
    setFontSize(fontSize)
    renderWorkspace(true)
    await act(settle)
    const left = screen.getByRole('button', { name: 'Toggle sidebar' })
    const toggle = screen.getByRole('button', { name: 'Open files sidebar' })
    const rect = toggle.getBoundingClientRect()
    expect(rect.top).toBe(left.getBoundingClientRect().top)
    expect(rect.right).toBe(width - 12)
    expect(left.closest('[data-window-titlebar]')).toContainElement(toggle)
    const chat = screen.getByTestId('conversation')
    const background = getComputedStyle(chat).backgroundColor
    const workspace = chat.closest('main')!
    expect(getComputedStyle(workspace).backgroundColor).toBe(background)
    await act(async () => {
      await userEvent.click(toggle)
    })
    expect(getComputedStyle(workspace).backgroundColor).toBe(background)
    await act(settle)
    expect(screen.getByRole('button', { name: 'Close files sidebar' })).toBe(
      toggle
    )
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await act(async () => {
      await userEvent.click(left)
    })
    await act(settle)
    expect(toggle.getBoundingClientRect()).toMatchObject({
      top: rect.top,
      right: rect.right,
    })
    const files = screen.getByRole('complementary')
    expectNoHorizontalOverflow(files)
    for (
      let node = files.parentElement;
      node && node !== workspace;
      node = node.parentElement
    ) {
      expect(['rgba(0, 0, 0, 0)', background]).toContain(
        getComputedStyle(node).backgroundColor
      )
    }
    await act(async () => {
      await userEvent.click(toggle)
    })
    await act(settle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
  }
)

vi.mock('@/services/agent/tauri', async (original) => ({
  ...(await original<typeof import('@/services/agent/tauri')>()),
  listAgentWorkspace: async ({ relativePath }: { relativePath?: string }) =>
    relativePath
      ? [{ name: 'notes.md', path: 'docs/notes.md', kind: 'file' }]
      : [{ name: 'docs', path: 'docs', kind: 'directory' }],
  readAgentWorkspaceText: async ({ rootId }: { rootId: string }) => ({
    content: '# Notes from ' + rootId,
    truncated: false,
  }),
}))

it('returns to the selected nested file without carrying it into another task', async () => {
  await page.viewport(1280, 800)
  seedServiceHub()
  const task = (id: string) =>
    withTranslations(
      <div style={{ height: 720 }}>
        <AgentWorkspaceLayout
          piAgent
          threadId={id}
          workspace={{
            primaryRoot: {
              rootId: id,
              path: '/' + id,
              name: id,
              canEdit: false,
            },
            externalRoots: [],
          }}
          onAddExternal={vi.fn()}
          refreshKey={0}
        >
          <div className="chat-thread flex-1">{id}</div>
        </AgentWorkspaceLayout>
      </div>
    )
  const view = render(task('design'))
  await act(settle)
  for (const name of ['Open files sidebar', 'docs', 'notes.md']) {
    const button = await screen.findByRole('button', { name })
    await act(async () => {
      await userEvent.click(button)
    })
  }
  const heading = { name: 'Notes from design' }
  expect(await screen.findByRole('heading', heading)).toBeVisible()
  view.rerender(task('research'))
  await act(settle)
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  view.rerender(task('design'))
  await screen.findByRole('heading', heading)
  await act(settle)
  expect(
    screen.getByRole('tab', { name: 'notes.md', selected: true })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'notes.md', current: true })
  ).toBeVisible()
  expect(
    screen.getByRole('complementary').getBoundingClientRect().width
  ).toBeGreaterThan(0)
})
