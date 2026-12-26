import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

import { useImageGenerationStore } from '@/stores/image-generation-store'
import { useVideoGenerationStore } from '@/stores/video-generation-store'
import { withTranslations } from '@/test/layout'
import { LeaveGenerationDialog } from './LeaveGenerationDialog'

vi.mock('@/stores/provider-registry-store', () => ({
  useProviderRegistryStore: vi.fn(),
}))

afterEach(() => {
  act(() => {
    useImageGenerationStore.setState({ generating: false })
    useVideoGenerationStore.setState({ generating: false })
  })
})

async function setup(pathname: string) {
  window.history.replaceState(null, '', pathname)
  // TanStack's memory history does not implement navigation blockers.
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
    window.history.replaceState(null, '', '/')
  })
  const root = createRootRoute({ component: LeaveGenerationDialog })
  const router = createRouter({
    history,
    routeTree: root.addChildren(
      ['/', '/images', '/images/$workflow', '/videos', '/settings'].map(
        (path) => createRoute({ getParentRoute: () => root, path })
      )
    ),
  })
  await router.load()
  render(withTranslations(<RouterProvider router={router} />))
  return history
}

it.each([
  ['/images', useImageGenerationStore, '/videos'],
  ['/images/edit', useImageGenerationStore, '/'],
  ['/videos', useVideoGenerationStore, '/images'],
] as const)(
  'waits for confirmation before leaving %s',
  async (from, store, to) => {
    const history = await setup(from)
    act(() => store.setState({ generating: true }))
    await act(async () => history.push(to))
    const dialog = await screen.findByRole('dialog', {
      name: 'Leave this page?',
    })
    expect(dialog).toHaveAccessibleDescription(
      /generation will most likely stop/
    )
    expect(history.location.pathname).toBe(from)
    const stay = screen.getByRole('button', { name: 'Stay' })
    expect(stay).toHaveFocus()
    fireEvent.click(stay)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(history.location.pathname).toBe(from)

    await act(async () => history.push(to))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    })
    await waitFor(() => expect(history.location.pathname).toBe(to))
    expect(store.getState().generating).toBe(true)
    await act(async () => history.push('/settings'))
    await waitFor(() => expect(history.location.pathname).toBe('/settings'))
  }
)

it('leaves idle pages freely and keeps app shutdown separate', async () => {
  const history = await setup('/images')
  await act(async () => history.push('/videos'))
  expect(history.location.pathname).toBe('/videos')
  act(() => useVideoGenerationStore.setState({ generating: true }))
  const close = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(close)
  expect(close.defaultPrevented).toBe(false)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('allows changing image modes and dismisses the warning on Escape or completion', async () => {
  useImageGenerationStore.setState({ generating: true })
  const history = await setup('/images')
  await act(async () => history.push('/images/edit?model=test'))
  await waitFor(() => expect(history.location.pathname).toBe('/images/edit'))
  await act(async () => history.replace('/settings'))
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(history.location.pathname).toBe('/images/edit')

  await act(async () => history.push('/videos'))
  await screen.findByRole('dialog')
  act(() => useImageGenerationStore.setState({ generating: false }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(history.location.pathname).toBe('/images/edit')
  await act(async () => history.push('/videos'))
  await waitFor(() => expect(history.location.pathname).toBe('/videos'))
})
