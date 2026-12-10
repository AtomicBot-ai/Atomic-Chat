import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useGitHubStarPrompt } from '../useGitHubStarPrompt'

const { notify, open, currentWindow } = vi.hoisted(() => ({
  notify: vi.fn(),
  open: vi.fn().mockResolvedValue(undefined),
  currentWindow: { label: 'main' },
}))
vi.mock('sonner', () => ({ toast: notify }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
}))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => currentWindow,
}))
vi.mock('@/hooks/useServiceHub', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useServiceHub')>()),
  getServiceHub: () => ({ opener: () => ({ open }) }),
}))

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  currentWindow.label = 'main'
})

const activeVisitsKey = 'atomic-github-star-active-visits'

function visit(streaming = true) {
  sessionStorage.clear()
  renderHook(() => useGitHubStarPrompt(streaming)).unmount()
}

it('asks once during the third active launch, across reloads and later launches', () => {
  visit(false)
  visit()
  renderHook(() => useGitHubStarPrompt(true)).unmount()
  visit(false)
  visit()
  expect(notify).not.toHaveBeenCalled()

  sessionStorage.clear()
  const chat = renderHook(({ streaming }) => useGitHubStarPrompt(streaming), {
    initialProps: { streaming: false },
  })
  expect(notify).not.toHaveBeenCalled()
  chat.rerender({ streaming: true })
  expect(notify).toHaveBeenCalledTimes(1)
  expect(open).not.toHaveBeenCalled()
  notify.mock.calls[0][1].action.onClick()
  expect(open).toHaveBeenCalledWith(
    'https://github.com/AtomicBot-ai/Atomic-Chat'
  )

  chat.rerender({ streaming: false })
  chat.rerender({ streaming: true })
  chat.unmount()
  visit()
  expect(localStorage.getItem(activeVisitsKey)).toBe('3')
  expect(notify).toHaveBeenCalledTimes(1)
})

it('does not count detached windows as new app launches', () => {
  currentWindow.label = 'thread-2'
  visit()
  visit()
  expect(localStorage.getItem(activeVisitsKey)).toBeNull()
  currentWindow.label = 'main'
  visit()
  expect(notify).not.toHaveBeenCalled()
})

it('waits until a streaming conversation is visible', () => {
  visit()
  visit()
  sessionStorage.clear()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  try {
    const chat = renderHook(({ streaming }) => useGitHubStarPrompt(streaming), {
      initialProps: { streaming: true },
    })
    expect(localStorage.getItem(activeVisitsKey)).toBe('2')
    expect(notify).not.toHaveBeenCalled()
    chat.rerender({ streaming: false })
    hidden.mockReturnValue(false)
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(notify).not.toHaveBeenCalled()
    chat.rerender({ streaming: true })
    expect(notify).toHaveBeenCalledTimes(1)
  } finally {
    hidden.mockRestore()
  }
})
