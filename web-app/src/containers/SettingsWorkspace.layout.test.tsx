import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { describe, expect, it, vi } from 'vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Button } from '@/components/ui/button'
import { settingsSectionSearch } from '@/lib/settings-navigation'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { ServerField, ServerPage } from './server/ServerPageParts'
import { Card, CardItem } from './Card'
import { SettingsNavigation } from './SettingsMenu'
import { SettingsProvider, SettingsWorkspace } from './SettingsWorkspace'
import { ConnectionSettings } from '@/routes/settings/connections'
import AgentHistoryCard from './AgentHistoryCard'

vi.mock('@/lib/platform/const', () => ({
  PlatformFeatures: {
    systemIntegrations: true,
    voiceInput: true,
    mediaGeneration: true,
    hardwareMonitoring: true,
    localApiServer: true,
    httpsProxy: true,
    remoteAccess: true,
  },
}))

vi.mock('@/hooks/useGeneralSetting', () => ({ useGeneralSetting: () => true }))

function Form() {
  return (
    <Card title="Appearance">
      <CardItem title="Theme" actions={<input aria-label="Draft" />} />
      <CardItem
        title="Font Size"
        description={'AtomicChat/Very-Long-Model-Name-'.repeat(5)}
        actions={<Button variant="outline">Extra Large</Button>}
      />
    </Card>
  )
}

function fixture(path = '/settings/general', compact = false) {
  const root = createRootRoute({
    component: () => (
      <SidebarProvider
        className="app-shell"
        minInsetWidth={compact ? 1000 : 500}
      >
        <SettingsProvider>
          {compact && <SidebarTrigger aria-label="Toggle sidebar" />}
          <aside className="flex w-[240px] shrink-0 flex-col">
            <SettingsNavigation />
          </aside>
          <main className="min-w-0 flex-1">
            <SettingsWorkspace>
              <Outlet />
            </SettingsWorkspace>
          </main>
        </SettingsProvider>
      </SidebarProvider>
    ),
  })
  const getParentRoute = () => root
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      createRoute({
        getParentRoute,
        path: '/',
        component: () => <Link to="/settings/general">Open preferences</Link>,
      }),
      createRoute({
        getParentRoute,
        path: '/settings/general',
        component: Form,
      }),
      createRoute({
        getParentRoute,
        path: '/settings/interface',
        component: Form,
      }),
      createRoute({
        getParentRoute,
        path: '/settings/chat-history',
        component: AgentHistoryCard,
      }),
      createRoute({
        getParentRoute,
        path: '/settings/connections',
        component: ConnectionSettings,
      }),
      createRoute({
        getParentRoute,
        path: '/settings/local-api-server',
        validateSearch: settingsSectionSearch,
        component: () => (
          <ServerPage title="Configuration">
            <details className="sp-panel">
              <summary>Advanced settings</summary>
              <ServerField label="Trusted hosts">
                <input />
              </ServerField>
            </details>
          </ServerPage>
        ),
      }),
      createRoute({
        getParentRoute,
        path: '/settings/https-proxy',
        validateSearch: settingsSectionSearch,
        component: () => (
          <Card>
            <CardItem title="Proxy URL" />
          </Card>
        ),
      }),
    ]),
  })
  render(withTranslations(<RouterProvider router={router} />))
  return router
}

it('opens all sources from Import chats under Conversations', async () => {
  fixture()
  const link = await screen.findByRole('link', { name: 'Import chats' })
  expect(link.parentElement?.querySelector('h2')?.textContent).toBe(
    'Conversations'
  )
  fireEvent.click(link)
  await screen.findByRole('heading', { name: 'Import chats' })
  screen.getByRole('heading', { name: 'Choose a source' })
  screen.getByRole('button', { name: 'Choose chats from Codex' })
  screen.getByRole('button', { name: 'Choose chats from Claude Code' })
  screen.getByRole('button', { name: 'Choose chats from Pi' })
  screen.getByRole('button', { name: 'Choose chats from GitHub Copilot CLI' })
})

describe.each(['light', 'dark'] as const)('Settings in %s mode', (theme) => {
  it.each(
    [1024, 1280].flatMap((width) =>
      [DEFAULT_FONT_SIZE, XL_FONT_SIZE].map((font) => ({ width, font }))
    )
  )(
    'keeps the form and search inside their columns at $width / $font',
    async ({ width, font }) => {
      await page.viewport(width, 800)
      setFontSize(font)
      setTheme(theme)
      fixture()
      await screen.findByLabelText('Draft')
      await settle()
      const sidebar = document.querySelector('.settings-sidebar')!
      const main = document.querySelector('.settings-main')!
      expectNoHorizontalOverflow(sidebar)
      expectNoHorizontalOverflow(main)
      expectNoHorizontalOverflow(
        screen.getByRole('group', { name: 'Font Size' })
      )
      expect(
        document
          .querySelector('.settings-content-column')!
          .getBoundingClientRect().width
      ).toBeLessThanOrEqual(680)
      const input = screen.getByRole('searchbox')
      const top = input.getBoundingClientRect().top
      sidebar.querySelector('nav')!.scrollTop = 500
      expect(input.getBoundingClientRect().top).toBe(top)
      expect(document.documentElement.scrollWidth).toBe(width)
    }
  )
})

it('preserves a draft while searching and jumps to a matching control on Enter', async () => {
  await page.viewport(1280, 800)
  const router = fixture()
  const draft = await screen.findByLabelText('Draft')
  fireEvent.change(draft, { target: { value: 'unsaved' } })
  fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
  const search = screen.getByRole('searchbox')
  expect(search).toHaveFocus()
  fireEvent.change(search, { target: { value: 'nonexistent settings' } })
  expect(screen.getByText('No settings found')).toBeVisible()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.getByLabelText('Draft')).toHaveValue('unsaved')
  fireEvent.change(search, { target: { value: 'font size' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/settings/interface')
  )
  await waitFor(() =>
    expect(screen.getByRole('group', { name: 'Font Size' })).toHaveFocus()
  )
  expect(screen.getByRole('group', { name: 'Font Size' })).toHaveAttribute(
    'data-settings-highlight'
  )
})

it('keeps network forms inside Settings and returns to the preceding screen', async () => {
  await page.viewport(1280, 800)
  const router = fixture('/?mode=agent')
  fireEvent.click(await screen.findByText('Open preferences'))
  await screen.findByLabelText('Draft')
  fireEvent.click(screen.getByRole('link', { name: 'Connections' }))
  fireEvent.click(await screen.findByText('HTTPS Proxy'))
  const back = await screen.findByLabelText('Back to Connections')
  expect(router.state.location.search).toMatchObject({ section: 'settings' })
  expect(screen.getByRole('link', { name: 'Connections' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  fireEvent.click(back)
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }))
  await screen.findByText('Open preferences')
  expect(router.state.location.href).toBe('/?mode=agent')
})

it('lists matches inside the overlay on a compact window', async () => {
  await page.viewport(1024, 800)
  fixture('/settings/general', true)
  await screen.findByLabelText('Draft')
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'font size' },
  })
  expect(
    within(screen.getByRole('navigation')).getByText('Font Size')
  ).toBeVisible()
})

it.each(['click', 'Enter'])(
  'closes the compact panel and focuses a selected search result via %s',
  async (method) => {
    await page.viewport(820, 540)
    setFontSize(XL_FONT_SIZE)
    setTheme('dark')
    const router = fixture('/settings/general', true)
    const toggle = await screen.findByRole('button', { name: 'Toggle sidebar' })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const search = screen.getByRole('searchbox')
    search.focus()
    fireEvent.change(search, { target: { value: 'font size' } })
    if (method === 'click') {
      fireEvent.click(screen.getByRole('link', { name: /Font Size/ }))
    } else {
      expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false)
    }
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/settings/interface')
    )
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Font Size' })).toHaveFocus()
    )
  }
)

it('expands advanced fields selected from search results', async () => {
  await page.viewport(1280, 800)
  const router = fixture()
  await screen.findByLabelText('Draft')
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'trusted hosts' },
  })
  fireEvent.click(screen.getByRole('link', { name: /Trusted hosts/ }))
  const field = await screen.findByLabelText('Trusted hosts')
  await waitFor(() => expect(field.closest('details')).toHaveAttribute('open'))
  expect(field.closest('.sp-field')).toHaveFocus()
  expect(field).toBeVisible()
  expect(router.state.location.search).toMatchObject({ section: 'settings' })
})

it('keeps About reachable below the fold in a short window', async () => {
  await page.viewport(1024, 520)
  fixture()
  await screen.findByLabelText('Draft')
  await settle()
  const nav = screen.getByRole('navigation')
  expect(nav.scrollHeight).toBeGreaterThan(nav.clientHeight)
  nav.scrollTop = nav.scrollHeight
  const about = within(nav).getByRole('link', { name: 'About Atomic Chat' })
  expect(nav.getBoundingClientRect().bottom).toBeLessThanOrEqual(520)
  expect(about.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    nav.getBoundingClientRect().bottom - 8
  )
})
