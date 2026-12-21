import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { SettingsNavigation } from '@/containers/SettingsMenu'
import {
  SettingsProvider,
  SettingsWorkspace,
} from '@/containers/SettingsWorkspace'
import { Route as oldAccount } from '@/routes/account/index'
import { Route as oldRemote } from '@/routes/account/remote'
import { Route as parent } from '../account'
import { Route as account } from '../account/index'
import { Route as remote } from '../account/remote'
import type { AccountService } from '@/services/account/types'
import { resetAccountStore } from '@/stores/account-store'
import { withTranslations } from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'

vi.mock('@/hooks/useGeneralSetting', () => ({
  useGeneralSetting: () => true,
}))
vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({ compact: false, isMobile: false }),
}))

const features = vi.hoisted(() => ({ accounts: true }))
vi.mock('@/lib/platform/const', () => ({ PlatformFeatures: features }))
vi.mock('@/containers/account/remote/RemoteModelsPage', () => ({
  RemoteModelsPage: () => <div>Remote content</div>,
}))

beforeEach(() => {
  features.accounts = true
  resetAccountStore()
})

// Unmount subscribers before the shared test setup resets the service hub.
afterEach(cleanup)

function openAccount(path: string, signedIn = false) {
  const user = {
    id: '1',
    displayName: 'Ada',
    email: 'ada@example.com',
    avatarUrl: null,
  }
  seedServiceHub({
    account: {
      status: async () => ({ signedIn, user: signedIn ? user : null }),
      providers: async () => ['email'],
      onChanged: async () => () => {},
      profile: async () => ({ user }),
      sessions: async () => [],
    } as unknown as AccountService,
  })
  const root = createRootRoute({
    component: () => (
      <SettingsProvider>
        <SettingsNavigation />
        <SettingsWorkspace>
          <Outlet />
        </SettingsWorkspace>
      </SettingsProvider>
    ),
  })
  const getParentRoute = () => root
  const settings = createRoute({
    getParentRoute,
    path: '/settings/account',
    ...parent.options,
  })
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      createRoute({
        getParentRoute,
        path: '/',
        component: () => <div>Home</div>,
      }),
      createRoute({ getParentRoute, path: '/account/', ...oldAccount.options }),
      createRoute({
        getParentRoute,
        path: '/account/remote',
        ...oldRemote.options,
      }),
      settings.addChildren([
        createRoute({
          getParentRoute: () => settings,
          path: '/',
          ...account.options,
        }),
        createRoute({
          getParentRoute: () => settings,
          path: 'remote',
          ...remote.options,
        }),
      ]),
    ]),
  })
  render(withTranslations(<RouterProvider router={router} />))
  return router
}

it.each([false, true])(
  'opens Remote models from Account (signed in: %s)',
  async (signedIn) => {
    const router = openAccount('/account', signedIn)
    const link = await screen.findByRole('link', { name: 'Remote models' })
    expect(router.state.location.pathname).toBe('/settings/account')
    expect(router.history.length).toBe(1)
    if (signedIn) {
      const devices = await screen.findByTestId('account-devices')
      const remove = screen.getByTestId('account-delete')
      expect(
        devices.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(
        link.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    } else {
      expect(screen.getByTestId('account-sign-in')).toBeVisible()
    }
    fireEvent.click(link)
    expect(await screen.findByText('Remote content')).toBeVisible()
    expect(router.state.location.pathname).toBe('/settings/account/remote')
    expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.queryByRole('link', { name: 'Remote models' })).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: 'Back to Account' }))
    expect(
      await screen.findByRole('heading', { name: 'Account' })
    ).toBeVisible()
    expect(
      await screen.findByTestId(
        signedIn ? 'account-devices' : 'account-sign-in'
      )
    ).toBeVisible()
    expect(router.state.location.pathname).toBe('/settings/account')
  }
)

it('finds Remote models through the Settings search', async () => {
  const router = openAccount('/settings/account')
  const search = await screen.findByRole('searchbox')
  fireEvent.change(search, { target: { value: 'sharing' } })
  expect(screen.getByRole('heading', { name: 'Search results' })).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: 'Remote models' }))
  expect(await screen.findByText('Remote content')).toBeVisible()
  expect(router.state.location.pathname).toBe('/settings/account/remote')
  expect(search).toHaveValue('')
})

it('replaces the old remote address without an extra history entry', async () => {
  const router = openAccount('/account/remote')
  expect(await screen.findByText('Remote content')).toBeVisible()
  expect(router.state.location.pathname).toBe('/settings/account/remote')
  expect(router.history.length).toBe(1)
})

it.each([
  '/settings/account',
  '/settings/account/remote',
  '/account/',
  '/account/remote',
])('guards %s when accounts are unavailable', async (path) => {
  features.accounts = false
  const router = openAccount(path)
  expect(await screen.findByText('Home')).toBeVisible()
  expect(router.state.location.pathname).toBe('/')
})
