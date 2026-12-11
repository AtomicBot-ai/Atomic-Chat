import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockListen = vi.fn()

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ listen: mockListen }),
}))

vi.mock('@/lib/platform/utils', () => ({
  isPlatformTauri: () => true,
}))

import { useTauriDragDrop } from '@/containers/chatInput/useTauriDragDrop'

const options = {
  enabled: true,
  onDragOver: vi.fn(),
  onDragLeave: vi.fn(),
  onDrop: vi.fn(),
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('useTauriDragDrop', () => {
  it('detaches a listener that resolves after unmount', async () => {
    let detachments = 0
    let resolveRegistration: (fn: () => void) => void = () => {}
    mockListen.mockResolvedValue(vi.fn()).mockReturnValueOnce(
      new Promise<() => void>((resolve) => {
        resolveRegistration = resolve
      })
    )

    const { unmount } = renderHook(() => useTauriDragDrop(options))
    unmount()
    resolveRegistration(() => {
      detachments += 1
    })

    await vi.waitFor(() => expect(detachments).toBe(1))
  })

  it('handles a stale native listener while detaching every listener once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const teardowns = Array.from({ length: 4 }, () => vi.fn(async () => {}))
    teardowns[1].mockRejectedValue(new Error('listener already removed'))
    for (const teardown of teardowns) mockListen.mockResolvedValueOnce(teardown)
    const { unmount } = renderHook(() => useTauriDragDrop(options))
    const drop = mockListen.mock.calls.find(
      ([event]) => event === 'tauri://drag-drop'
    )![1]
    drop({ payload: { paths: ['fixture.png'] } })
    unmount()
    drop({ payload: { paths: ['late.png'] } })
    expect(options.onDrop.mock.calls).toEqual([[['fixture.png']]])
    unmount()
    await vi.waitFor(() => {
      for (const teardown of teardowns)
        expect(teardown).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalled()
    })
    warn.mockRestore()
  })
})
