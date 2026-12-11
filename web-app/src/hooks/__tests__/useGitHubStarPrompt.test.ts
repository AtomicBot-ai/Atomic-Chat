import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  useApiGitHubStarPrompt,
  useGitHubStarPrompt,
} from '../useGitHubStarPrompt'

const { notify, currentWindow, invoke, listen } = vi.hoisted(() => ({
  notify: vi.fn(),
  invoke: vi.fn(),
  listen: vi.fn(),
  currentWindow: { label: 'main' },
}))
vi.mock('@/components/GitHubStarPrompt', () => ({
  showGitHubStarPrompt: notify,
}))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke,
}))
vi.mock('@tauri-apps/api/event', () => ({ listen }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => currentWindow,
}))
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  currentWindow.label = 'main'
  invoke.mockResolvedValue(false)
  listen.mockResolvedValue(vi.fn())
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

it('shares a launch between a chat, a live API request, and the startup snapshot', async () => {
  visit()
  sessionStorage.clear()
  invoke.mockResolvedValue(true)
  const api = renderHook(() => useApiGitHubStarPrompt())
  await waitFor(() => expect(localStorage.getItem(activeVisitsKey)).toBe('2'))
  expect(invoke).toHaveBeenCalledWith('has_served_model_request')
  expect(listen.mock.calls[0][0]).toBe('local-api://model-request-served')
  act(() => listen.mock.calls[0][1]())
  renderHook(() => useGitHubStarPrompt(true)).unmount()
  expect(localStorage.getItem(activeVisitsKey)).toBe('2')
  expect(notify).not.toHaveBeenCalled()
  api.unmount()

  sessionStorage.clear()
  invoke.mockResolvedValue(false)
  renderHook(() => useApiGitHubStarPrompt())
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
  act(() => listen.mock.calls[1][1]())
  expect(notify).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem(activeVisitsKey)).toBe('3')
})

it('remembers a third API launch in the background until the main window is visible', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  try {
    localStorage.setItem(activeVisitsKey, '2')
    invoke.mockResolvedValue(true)
    const background = renderHook(() => useApiGitHubStarPrompt())
    await waitFor(() =>
      expect(localStorage.getItem(activeVisitsKey)).toBe('pending')
    )
    expect(notify).not.toHaveBeenCalled()
    background.unmount()
    sessionStorage.clear()
    invoke.mockResolvedValue(false)
    renderHook(() => useApiGitHubStarPrompt())
    hidden.mockReturnValue(false)
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(localStorage.getItem(activeVisitsKey)).toBe('3')
    expect(notify).toHaveBeenCalledTimes(1)
  } finally {
    hidden.mockRestore()
  }
})

it('honours previously shown prompts when an API client uses the server', async () => {
  localStorage.setItem(activeVisitsKey, '3')
  invoke.mockResolvedValue(true)
  renderHook(() => useApiGitHubStarPrompt())
  await waitFor(() => expect(invoke).toHaveBeenCalled())
  act(() => listen.mock.calls[0][1]())
  expect(localStorage.getItem(activeVisitsKey)).toBe('3')
  expect(notify).not.toHaveBeenCalled()
})
