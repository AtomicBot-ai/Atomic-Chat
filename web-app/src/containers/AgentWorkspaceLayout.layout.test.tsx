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
  expectSameHeight,
  expectVerticallyCentered,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import { AgentWorkspaceLayout } from './AgentWorkspaceLayout'
import HeaderPage from './HeaderPage'
import { MessageItem } from './MessageItem'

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
          <HeaderPage>Project task</HeaderPage>
          <AgentWorkspaceLayout
            piAgent={files}
            threadView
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
            <div className="chat-thread flex min-w-0 flex-1 flex-col" data-testid="conversation">
              <div data-testid="messages" className="min-h-0 flex-1 overflow-y-auto" />
            </div>
          </AgentWorkspaceLayout>
        </SidebarInset>
      </SidebarProvider>
    )
  )
}

it.each([true, false])(
  'keeps the results toggle below the tabs with files available: %s',
  async (files) => {
    await page.viewport(1280, 800)
    seedServiceHub()
    renderWorkspace(files)
    await act(settle)
    const left = screen.getByRole('button', { name: 'Toggle sidebar' })
    const toggle = screen.getByRole('button', { name: 'Open results' })
    const rect = toggle.getBoundingClientRect()
    const header = screen.getByText('Project task').closest('[data-page-header]')!
    const bounds = header.getBoundingClientRect()
    expect(rect.top).toBeGreaterThanOrEqual(bounds.bottom)
    expect(rect.width).toBe(left.getBoundingClientRect().width)
    expect(toggle).not.toHaveAttribute('title')
    expect(left.closest('[data-window-titlebar]')).not.toContainElement(toggle)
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
    expect(panel.getBoundingClientRect().top).toBe(bounds.bottom)
    expect(header.getBoundingClientRect().width).toBe(bounds.width)
    expect(toggle.getBoundingClientRect().right).toBeLessThanOrEqual(
      chat.getBoundingClientRect().right
    )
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
  'exchanges Files for an in-panel close button at %i px in %s mode',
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
    expect(toggle).toHaveTextContent('Files')
    expect(rect.width).toBeGreaterThan(54)
    const chat = screen.getByTestId('conversation')
    const header = screen.getByText('Project task').closest('[data-page-header]')!
    const bounds = header.getBoundingClientRect()
    const messages = screen.getByTestId('messages')
    const messagesTop = messages.getBoundingClientRect().top
    expect(chat.parentElement).toContainElement(toggle)
    expect(left.closest('[data-window-titlebar]')).not.toContainElement(toggle)
    expect(rect.top).toBeCloseTo(header.getBoundingClientRect().bottom + 8, 0)
    expect(rect.right).toBeCloseTo(chat.getBoundingClientRect().right - 8, 0)
    expect(rect.bottom).toBeLessThanOrEqual(messagesTop)
    const background = getComputedStyle(chat).backgroundColor
    const workspace = chat.closest('main')!
    expect(getComputedStyle(workspace).backgroundColor).toBe(background)
    await act(async () => {
      await userEvent.click(toggle)
    })
    expect(getComputedStyle(workspace).backgroundColor).toBe(background)
    await act(settle)
    const files = screen.getByRole('complementary')
    const close = screen.getByRole('button', { name: 'Hide files' })
    expect(files).toContainElement(close)
    expect(files.getBoundingClientRect().top).toBe(bounds.bottom)
    expect(header.getBoundingClientRect().width).toBe(bounds.width)
    expect(messages.getBoundingClientRect().top).toBe(messagesTop)
    expect(toggle.closest('[inert]')).not.toBeNull()
    expect(toggle.closest('.workspace-files-trigger')!.getBoundingClientRect().width).toBe(0)
    expect(screen.queryByRole('button', { name: 'Open files sidebar' })).toBeNull()
    expectVerticallyCentered(close, screen.getByRole('heading', { name: 'Project Files' }))
    await act(async () => {
      await userEvent.click(left)
    })
    await act(settle)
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
      await userEvent.click(close)
    })
    await act(settle)
    const restored = screen.getByRole('button', { name: 'Open files sidebar' })
    expect(restored).toHaveFocus()
    expect(messages.getBoundingClientRect().top).toBe(messagesTop)
    expect(restored.getBoundingClientRect()).toMatchObject({
      top: rect.top,
      right: rect.right,
    })
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
  }
)

vi.mock('@/services/agent/tauri', async (original) => ({
  ...(await original<typeof import('@/services/agent/tauri')>()),
  listAgentWorkspace: async ({ relativePath }: { relativePath?: string }) =>
    relativePath
      ? [{ name: 'notes.md', path: 'docs/notes.md', kind: 'file' }]
      : [{ name: 'docs', path: 'docs', kind: 'directory' }],
  statAgentWorkspaceFile: vi.fn(async () => ({ size: 15, modifiedMs: 1 })),
  readAgentWorkspaceText: async ({ rootId }: { rootId: string }) => ({
    content: '# Notes from ' + rootId,
    truncated: false,
  }),
}))

it.each([
  [1280, '/linked', 'file:///linked/docs/notes.md'],
  [1024, '/linked', 'file:///linked/docs/notes.md'],
  [768, '/linked', 'file:///linked/docs/notes.md'],
  [1280, String.raw`\\?\C:\My Project`, 'file:///c:/My Project/DOCS/Notes.md'],
] as const)(
  'opens an Agent link with its selected tree row when space permits at %i px in %s',
  async (width, path, href) => {
    await page.viewport(width, 800)
    seedServiceHub()
    const workspace = {
      primaryRoot: {
        rootId: 'linked',
        path,
        name: 'linked',
        canEdit: true,
      },
      externalRoots: [],
    }
    const threadId = 'links-' + width + path
    render(
      withTranslations(
        <div style={{ height: 720 }}>
          <AgentWorkspaceLayout
            piAgent
            threadId={threadId}
            workspace={workspace}
            onAddExternal={vi.fn()}
            refreshKey={0}
          >
            <div className="chat-thread min-w-0 flex-1">
              <MessageItem
                agentFiles={{ threadId, workspace, docked: true }}
                message={{
                  id: 'notes',
                  role: 'assistant',
                  parts: [
                    {
                      type: 'text',
                      text: `[Project notes](${href})`,
                    },
                  ],
                }}
                isFirstMessage={false}
                isLastMessage
                status="ready"
                hideActions
              />
            </div>
          </AgentWorkspaceLayout>
        </div>
      )
    )
    await act(settle)
    expect(screen.queryByRole('complementary')).toBeNull()
    await act(async () => {
      await userEvent.click(screen.getByRole('link', { name: 'Project notes' }))
    })
    const heading = await screen.findByRole('heading', {
      name: 'Notes from linked',
    })
    await act(settle)
    expect(heading).toBeVisible()
    if (width <= 990) {
      expect(screen.queryByRole('complementary')).toBeNull()
      await act(async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Hide preview' }))
      })
      await act(settle)
    }
    const file = await screen.findByRole('button', {
      name: 'notes.md',
      current: true,
    })
    expect(file).toBeVisible()
    expect(screen.getByRole('button', { name: 'docs' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    if (width > 990) {
      const preview = screen.getByRole('region', { name: 'Preview' })
      const files = screen.getByRole('complementary', { name: 'Project Files' })
      const documentBox = preview.getBoundingClientRect()
      const filesBox = files.getBoundingClientRect()
      expectSameHeight([preview, files])
      const bounds = preview.closest('.workspace-layout')!.getBoundingClientRect()
      expect(documentBox.top).toBe(filesBox.top)
      expect(documentBox.top).toBe(bounds.top)
      expect(documentBox.bottom).toBe(bounds.bottom)
      expect(filesBox.right).toBeCloseTo(bounds.right, 0)
      for (const panel of [preview, files]) {
        expect(getComputedStyle(panel).boxShadow).toBe('none')
        expect(getComputedStyle(panel).borderWidth).toBe('0px')
      }
      expect(filesBox.left - documentBox.right).toBeCloseTo(4, 0)
      expectVerticallyCentered(
        screen.getByRole('tab', { selected: true }),
        screen.getByRole('heading', { name: 'Project Files' })
      )
      expect(file.getBoundingClientRect().left).toBeGreaterThan(
        heading.getBoundingClientRect().right
      )
      // Files and the preview release their columns independently.
      act(() => screen.getByRole('button', { name: 'Hide files' }).click())
      expect(preview.getBoundingClientRect().left).toBeCloseTo(documentBox.left, 0)
      await act(settle)
      const expandedLeft = preview.getBoundingClientRect().left
      expect(expandedLeft).toBeGreaterThan(documentBox.left)
      act(() => screen.getByRole('button', { name: 'Open files sidebar' }).click())
      expect(preview.getBoundingClientRect().left).toBeCloseTo(expandedLeft, 0)
      await act(settle)
      expect(preview.getBoundingClientRect().left).toBeCloseTo(documentBox.left, 0)
    }
    expectNoHorizontalOverflow(screen.getByRole('complementary'))
  }
)

it('offers Files only after the Agent draft becomes a task', async () => {
  await page.viewport(1280, 800)
  seedServiceHub()
  const workspace = {
    primaryRoot: {
      rootId: 'draft',
      path: '/Downloads',
      name: 'Downloads',
      canEdit: true,
    },
    externalRoots: [],
  }
  const layout = (startView: boolean) =>
    withTranslations(
      <div style={{ height: 720 }}>
        <AgentWorkspaceLayout
          startView={startView}
          piAgent
          threadView
          threadId={startView ? 'start' : 'submitted'}
          workspace={workspace}
          onAddExternal={vi.fn()}
          refreshKey={0}
        >
          <div className="flex-1" data-testid="conversation" />
        </AgentWorkspaceLayout>
      </div>
    )
  const view = render(layout(true))
  const open = { name: 'Open files sidebar' }
  await act(settle)
  const width = screen.getByTestId('conversation').clientWidth
  expect(screen.queryByRole('button', open)).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()

  view.rerender(layout(false))
  await act(settle)
  expect(screen.getByTestId('conversation').clientWidth).toBe(width)
  act(() => screen.getByRole('button', open).click())
  await act(settle)
  expect(screen.getByText('Downloads')).toBeVisible()
  expect(screen.getByTestId('conversation').clientWidth).toBeLessThan(width)
  act(() => screen.getByRole('button', { name: 'docs' }).click())
  await act(settle)
  expect(screen.getByText('notes.md')).toBeVisible()

  view.rerender(layout(true))
  await act(settle)
  expect(screen.queryByRole('button', open)).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(screen.getByTestId('conversation').clientWidth).toBe(width)

  view.rerender(layout(false))
  await act(settle)
  expect(screen.getByText('notes.md')).toBeVisible()
  await act(async () => {
    await userEvent.keyboard('{Escape}')
  })
  await act(settle)
  expect(screen.getByRole('button', open)).toHaveFocus()
})

it('returns to the selected nested file without carrying it into another task', async () => {
  await page.viewport(1280, 800)
  seedServiceHub()
  const task = (id: string) =>
    withTranslations(
      <div style={{ height: 720 }}>
        <AgentWorkspaceLayout
          piAgent
          threadView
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
  expect(screen.getByRole('button', { name: 'Open files sidebar' })).toBeVisible()
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  view.rerender(task('design'))
  await screen.findByRole('heading', heading)
  await act(settle)
  expect(screen.queryByRole('button', { name: 'Open files sidebar' })).toBeNull()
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

it.each([
  [1024, 768, 'dark', XL_FONT_SIZE],
  [1280, 990, 'light', DEFAULT_FONT_SIZE],
  [1440, 1120, 'dark', DEFAULT_FONT_SIZE],
  [1024, 621, 'light', DEFAULT_FONT_SIZE],
  [1024, 620, 'light', XL_FONT_SIZE],
] as const)(
  'shares the workspace at window %i and available width %i',
  async (windowWidth, width, theme, fontSize) => {
    await page.viewport(windowWidth, 800)
    seedServiceHub()
    setTheme(theme)
    setFontSize(fontSize)
    const workspace = {
      primaryRoot: {
        rootId: 'root',
        path: '/work',
        name: 'Project',
        canEdit: true,
      },
      externalRoots: [],
    }
    const { container } = render(
      withTranslations(
        <div className="flex flex-col" style={{ width, height: 680 }}>
          <HeaderPage>Active task</HeaderPage>
          <AgentWorkspaceLayout
            threadView
            piAgent
            threadId={'adaptive-' + width}
            workspace={workspace}
            onAddExternal={vi.fn()}
            refreshKey={0}
          >
            <div
              className="chat-thread min-w-0 flex-1 overflow-y-auto"
              data-testid="messages"
            >
              <div style={{ height: 2100 }} />
            </div>
          </AgentWorkspaceLayout>
        </div>
      )
    )
    const click = async (name: string) => {
      const button = await screen.findByRole('button', { name })
      await act(async () => {
        await userEvent.click(button)
      })
      await act(settle)
    }
    await act(settle)
    const chat = screen.getByTestId('messages')
    chat.scrollTop = 320
    await click('Open files sidebar')
    const files = () =>
      screen.getByRole('complementary', { name: 'Project Files' })
    expect(screen.getByText('Agent · Read and write')).toBeVisible()
    expectNoHorizontalOverflow(files())
    const header = screen.getByText('Active task').closest('[data-page-header]')!
    const top = header.getBoundingClientRect().bottom
    const filesRect = files().getBoundingClientRect()
    expect(filesRect.top).toBe(top)
    if (width <= 620) {
      expect(filesRect.width).toBeCloseTo(width, 0)
    } else {
      expect(filesRect.left - chat.getBoundingClientRect().right).toBeCloseTo(4, 0)
      if (width <= 990) {
        expect(filesRect.width).toBeCloseTo(Math.min(width * 0.45, 280) - 4, 0)
      }
    }
    await click('docs')
    await click('Hide files')
    await click('Open files sidebar')
    expect(
      await screen.findByRole('button', { name: 'notes.md' })
    ).toHaveAttribute('title', '/work/docs/notes.md')
    await click('notes.md')
    const preview = () => screen.getByRole('region', { name: 'Preview' })
    expect(
      await screen.findByRole('heading', { name: 'Notes from root' })
    ).toBeVisible()
    expect(preview().clientWidth).toBeGreaterThanOrEqual(
      width <= 620 ? width - 1 : 260
    )
    if (width <= 990) expect(screen.queryByRole('complementary')).toBeNull()
    else expect(files().clientWidth).toBeGreaterThan(190)
    expect(screen.getByRole('tab', { name: 'notes.md' })).toHaveAttribute(
      'title',
      '/work/docs/notes.md'
    )
    await click('Hide preview')
    expect(screen.queryByRole('tab')).toBeNull()
    expect(
      await screen.findByRole('button', { name: 'notes.md', current: true })
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Show preview' })).toBeNull()
    await click('notes.md')
    expect(screen.getAllByRole('tab', { name: 'notes.md' })).toHaveLength(1)
    expect(preview()).toBeVisible()
    const host = container.firstElementChild as HTMLElement
    host.style.width = '600px'
    await act(settle)
    expect(preview().clientWidth).toBe(600)
    expect(preview().getBoundingClientRect().top).toBe(top)
    expect(header.closest('[inert]')).toBeNull()
    expect(chat.closest('[inert]')).not.toBeNull()
    host.style.width = '1000px'
    await act(settle)
    expect(files().clientWidth).toBeGreaterThan(190)
    expect(preview().clientWidth).toBeCloseTo(420 - 4, 0)
    expectSameHeight([preview(), files()])
    expect(preview().getBoundingClientRect().top).toBe(top)
    expectVerticallyCentered(
      screen.getByRole('tab', { selected: true }),
      screen.getByRole('heading', { name: 'Project Files' })
    )
    expect(chat.clientWidth).toBeGreaterThanOrEqual(350)
    await click('Close tab for notes.md')
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show preview' })).toBeNull()
    expect(chat.scrollTop).toBe(320)
    expectNoHorizontalOverflow(host)
  }
)
