import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { localStorageKey } from '@/constants/localStorage'
import { useThreads } from '@/hooks/useThreads'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { KeyboardShortcutsProvider } from '@/providers/KeyboardShortcuts'
import { SearchDialog } from './SearchDialog'

const { navigate, location } = vi.hoisted(() => ({
  navigate: vi.fn(),
  location: { pathname: '/' },
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useRouter: () => ({ navigate, state: { location } }),
  useLocation: () => location,
}))
vi.mock('@/components/ui/sidebar', () => ({ useSidebar: () => ({}) }))
vi.mock('@/lib/extension', () => ({ ExtensionManager: {} }))

function Search() {
  const { open, setOpen } = useSearchDialog()
  return (
    <>
      <KeyboardShortcutsProvider />
      <button onClick={() => setOpen(true)}>Open search</button>
      <SearchDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

const modifier = /mac/i.test(navigator.userAgent)
  ? { metaKey: true }
  : { ctrlKey: true }
const historyKey = localStorageKey.recentSearches

describe('chat search', () => {
  beforeEach(() => {
    location.pathname = '/'
    navigate.mockClear()
    localStorage.removeItem(historyKey)
    useSearchDialog.getState().setOpen(true)
    useThreads.getState().setThreads([
      { id: TEMPORARY_CHAT_ID, title: 'Private draft', updated: 100 },
      { id: 'notes', title: 'Notes', updated: 1 },
      {
        id: 'agent',
        title: 'Deploy',
        updated: 9,
        metadata: { kind: 'agent', project: { name: 'Atlas' } },
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: String(index),
        title: 'Chat ' + index,
        updated: index + 2,
      })),
    ] as Thread[])
  })

  it('fills six recent slots with valid selections followed by last updated chats', () => {
    localStorage.setItem(
      historyKey,
      JSON.stringify(['notes', 'deleted', 'notes', TEMPORARY_CHAT_ID, 4])
    )
    render(<Search />)
    const input = screen.getByRole('combobox')
    expect(input).toHaveFocus()
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(7)
    expect(options[0]).toHaveTextContent('common:newChat')
    expect(options[1]).toHaveTextContent('Notescommon:navigation.workspace')
    expect(options[2]).toHaveTextContent('DeployAtlas')
    expect(options[6]).toHaveTextContent('Chat 2')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input).toHaveAttribute('aria-activedescendant', options[2].id)
    expect(options[2]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(navigate).toHaveBeenCalledWith({
      to: '/agent/$threadId',
      params: { threadId: 'agent' },
    })
    expect(useSearchDialog.getState().open).toBe(false)
    expect(JSON.parse(localStorage.getItem(historyKey)!)[0]).toBe('agent')
  })

  it('searches all titles, skips temporary chats and ignores IME confirmation', () => {
    localStorage.setItem(historyKey, '{')
    render(<Search />)
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'Private draft' } })
    expect(screen.getByText('common:noResultsFound')).toBeInTheDocument()
    expect(input).not.toHaveAttribute('aria-activedescendant')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: '  notes  ' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('option', { name: /Notes/ }))
    expect(navigate).toHaveBeenCalledWith({
      to: '/threads/$threadId',
      params: { threadId: 'notes' },
    })
    expect(localStorage.getItem(historyKey)).toBe('["notes"]')
  })

  it('returns focus on Escape and starts a fresh search on reopen', async () => {
    useSearchDialog.getState().setOpen(false)
    render(<Search />)
    const trigger = screen.getByRole('button')
    trigger.focus()
    fireEvent.click(trigger)
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'notes' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveFocus())
    fireEvent.click(trigger)
    expect(screen.getByRole('combobox')).toHaveValue('')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(navigate).toHaveBeenCalledWith({ to: '/' })
  })

  it('reserves contextual Find for threads and settings while global search works on non-Latin layouts', () => {
    useSearchDialog.getState().setOpen(false)
    const view = render(<Search />)
    const find = () => fireEvent.keyDown(window, { ...modifier, key: 'f' })
    find()
    expect(screen.getByRole('combobox')).toHaveFocus()
    act(() => useSearchDialog.getState().setOpen(false))
    for (const pathname of [
      '/settings/general',
      '/threads/notes',
      '/agent/agent',
    ]) {
      location.pathname = pathname
      view.rerender(<Search />)
      find()
      expect(useSearchDialog.getState().open).toBe(false)
    }
    fireEvent.keyDown(window, {
      ...modifier,
      shiftKey: true,
      key: 'А',
      code: 'KeyF',
    })
    expect(screen.getByRole('combobox')).toHaveFocus()
    fireEvent.keyDown(window, { ...modifier, key: 'n' })
    expect(useSearchDialog.getState().open).toBe(false)
    expect(navigate).toHaveBeenCalledWith({ to: '/' })
  })
})
