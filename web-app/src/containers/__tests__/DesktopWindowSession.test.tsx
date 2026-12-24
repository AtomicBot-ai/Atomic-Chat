import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppState } from '@/hooks/useAppState'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useConversationLayout } from '@/stores/conversation-layout-store'
import { DesktopWindowSession } from '../DesktopWindowSession'

const { events, invoke, stop, router } = vi.hoisted(() => ({
  events: new Map<string, () => void>(),
  invoke: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  router: {
    state: { location: { pathname: '/threads/one' } },
    navigate: vi.fn(),
  },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    events.set(name, handler)
    return () => events.delete(name)
  },
}))
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router }))
vi.mock('@/lib/pi/navigation', async () => {
  const { create } = await import('zustand')
  return {
    useChatMode: create(() => ({ mode: 'chat' })),
    homeFor: () => '/',
  }
})
vi.mock('@/utils/turnOffLocalApiServer', () => ({
  turnOffLocalApiServer: stop,
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('Desktop window session', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useInterfaceSettings.setState({
      keepTabsOnClose: true,
      confirmQuit: true,
    })
    useConversationLayout.setState({
      ids: ['one', 'two'],
      split: { left: 'one', right: 'two' },
    })
    useAppState.setState({ serverStatus: 'running' })
  })

  it('arms confirmation only for a running server and keeps it until stop completes', async () => {
    useAppState.setState({ serverStatus: 'stopped' })
    render(<DesktopWindowSession />)
    const policy = () =>
      invoke.mock.calls
        .filter(([command]) => command === 'set_quit_confirmation')
        .map(([, args]) => args.enabled)
    await waitFor(() => expect(policy()).toEqual([false]))
    act(() => {
      useAppState.getState().setServerStatus('running')
      useAppState.getState().setServerStatus('pending')
    })
    expect(policy()).toEqual([false, true])
    act(() => useAppState.getState().setServerStatus('stopped'))
    expect(policy()).toEqual([false, true, false])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('only closes tabs on request and clears the remembered split', async () => {
    render(<DesktopWindowSession />)
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_quit_confirmation', {
        enabled: true,
      })
    )
    act(() => events.get('atomic-window-hidden')!())
    expect(useConversationLayout.getState().ids).toEqual(['one', 'two'])
    act(() => {
      useInterfaceSettings.getState().setKeepTabsOnClose(false)
      events.get('atomic-window-hidden')!()
    })
    expect(useConversationLayout.getState()).toMatchObject({
      ids: [],
      split: null,
    })
    expect(router.navigate).toHaveBeenCalledWith({ to: '/', replace: true })
    expect(stop).not.toHaveBeenCalled()
  })

  it('keeps the session and preference on cancel', async () => {
    render(<DesktopWindowSession />)
    act(() => events.get('atomic-confirm-quit')!())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('common:cancel'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(invoke).toHaveBeenCalledWith('answer_quit_confirmation', {
      quit: false,
    })
    expect(stop).not.toHaveBeenCalled()
    expect(useInterfaceSettings.getState().confirmQuit).toBe(true)
  })

  it('allows retry and only approves exit after stopping the server', async () => {
    stop
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValueOnce(undefined)
    render(<DesktopWindowSession />)
    act(() => events.get('atomic-confirm-quit')!())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('settings:interface.quitAction'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'settings:interface.quitStopFailed'
    )
    expect(invoke).not.toHaveBeenCalledWith('answer_quit_confirmation', {
      quit: true,
    })
    expect(useInterfaceSettings.getState().confirmQuit).toBe(true)
    fireEvent.click(screen.getByText('settings:interface.quitAction'))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('answer_quit_confirmation', {
        quit: true,
      })
    )
    expect(useInterfaceSettings.getState().confirmQuit).toBe(false)
    expect(stop).toHaveBeenCalledTimes(2)
  })
})
