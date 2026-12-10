import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useParams } from '@tanstack/react-router'
import { setAgentInputStatus } from '@/stores/agent-input-status'
import ThreadList from '../ThreadList'
import type { MessagesService } from '@/services/messages/types'
import { seedServiceHub } from '@/test/service-hub'
import { togglePinnedThread } from '@/hooks/useSidebarLists'

const cloneMenu = vi.hoisted(() => ({
  clone: vi.fn(),
  ready: vi.fn(),
  activity: new EventTarget(),
  navigate: vi.fn(),
}))
vi.mock('@/stores/pi-agent-store', () => ({
  cloneAgentTask: cloneMenu.clone,
  agentTaskActivity: cloneMenu.activity,
  usePiStore: () => false,
  emptyView: {},
}))
vi.mock('@/services/pi-agent/tauri', () => ({
  checkCloneReady: cloneMenu.ready,
}))

// Render Link as a plain anchor, forwarding any extra props (e.g. the
// data-active / className the sidebar button merges onto it).
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, className, ...props }: any) => (
    <a
      href={typeof to === 'string' ? to : '#'}
      className={className}
      {...props}
    >
      {children}
    </a>
  ),
  useParams: vi.fn(),
  useNavigate: () => cloneMenu.navigate,
}))

// Lightweight sidebar mock that surfaces `isActive` as `data-active` so the
// test asserts the real wiring without pulling in the full sidebar context.
vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({ isMobile: false }),
  SidebarMenuItem: ({ children, className, ...props }: any) => (
    <li className={className} {...props}>
      {children}
    </li>
  ),
  SidebarMenuSubItem: ({ children, className, ...props }: any) => (
    <li className={className} {...props}>
      {children}
    </li>
  ),
  SidebarMenuButton: ({ children, isActive }: any) => (
    <div data-testid="thread-button" data-active={String(!!isActive)}>
      {children}
    </div>
  ),
  SidebarMenuSubButton: ({ children, isActive }: any) => (
    <div data-testid="thread-button" data-active={String(!!isActive)}>
      {children}
    </div>
  ),
  SidebarMenuAction: ({ children, showOnHover: _showOnHover, ...props }: any) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}))

vi.mock('@/hooks/useSidebarLists', () => ({
  togglePinnedThread: vi.fn(),
}))

// Dropdown menu and dialogs are not under test — collapse them to passthroughs.
vi.mock('@/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: any) => <div>{children}</div>
  const Item = ({ children, onSelect, disabled }: any) => (
    <div aria-disabled={disabled} onClick={disabled ? undefined : onSelect}>
      {children}
    </div>
  )
  return {
    DropdownMenu: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuItem: Item,
    DropdownMenuSeparator: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuSub: Pass,
    DropdownMenuSubContent: Pass,
    DropdownMenuSubTrigger: Pass,
  }
})

vi.mock('@/containers/dialogs', () => ({
  RenameThreadDialog: () => null,
  DeleteThreadDialog: () => null,
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

// "Open in new window" only exists on the desktop build.
vi.mock('@/lib/platform/utils', () => ({ isPlatformTauri: () => true }))

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
  LOCAL_LLAMACPP_PROVIDER: 'llamacpp-upstream',
}))

vi.mock('@/hooks/useThreads', () => ({
  useThreads: (selector: any) =>
    selector({
      threads: {},
      deleteThread: vi.fn(),
      renameThread: vi.fn(),
      updateThread: vi.fn(),
    }),
}))

// Mirror the real store: a stable state object backed by actual storage. Handing
// out fresh closures per render would retrigger the row's fetch effect.
vi.mock('@/hooks/useMessages', () => {
  const byThread = new Map<string, unknown[]>()
  const state = {
    getMessages: (threadId: string) => byThread.get(threadId) ?? [],
    setMessages: (threadId: string, messages: unknown[]) => {
      byThread.set(threadId, messages)
    },
    reset: () => byThread.clear(),
  }
  return { useMessages: (selector: any) => selector(state), __messages: state }
})

vi.mock('@/hooks/useThreadManagement', () => ({
  useThreadManagementStore: (selector: any) =>
    selector({ getFolderById: vi.fn(), folders: [] }),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@janhq/core', () => ({}))

// The selection "Open in new window" hands on; the real store pulls in core.
const modelSelection = vi.hoisted(() => ({
  selectedProvider: '',
  selectedModel: null as { id: string } | null,
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: { getState: () => modelSelection },
}))

const threads: Thread[] = [
  { id: 'thread-1', title: 'First chat', updated: 2 },
  { id: 'thread-2', title: 'Second chat', updated: 1 },
]

const PREVIEW_TEXT = 'Which quant fits my GPU?'

const previewMessages = [
  {
    role: 'user',
    content: [{ type: 'text', text: { value: PREVIEW_TEXT } }],
  },
]

let fetchMessages: ReturnType<typeof vi.fn>

describe('ThreadList active highlight', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    const { __messages } = (await import('@/hooks/useMessages')) as unknown as {
      __messages: { reset: () => void }
    }
    __messages.reset()
    fetchMessages = vi.fn().mockResolvedValue(previewMessages)
    seedServiceHub({
      messages: {
        fetchMessages,
      } as unknown as MessagesService,
    })
  })

  it('marks the open thread active and the others inactive', async () => {
    vi.mocked(useParams).mockReturnValue({ threadId: 'thread-1' } as never)

    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    const activeButton = screen
      .getByText('First chat')
      .closest('[data-testid="thread-button"]')
    const inactiveButton = screen
      .getByText('Second chat')
      .closest('[data-testid="thread-button"]')

    expect(activeButton).toHaveAttribute('data-active', 'true')
    expect(inactiveButton).toHaveAttribute('data-active', 'false')
  })

  it('marks the waiting task while a different chat is open and removes the badge after an answer', async () => {
    vi.mocked(useParams).mockReturnValue({ threadId: 'thread-2' } as never)
    const task = { ...threads[0], metadata: { kind: 'agent' } }

    await act(async () => {
      render(<ThreadList threads={[task, threads[1]]} />)
      setAgentInputStatus(task.id, { kind: 'waiting' })
    })

    const taskRow = screen.getByText('First chat').closest('a')
    const chatRow = screen.getByText('Second chat').closest('a')
    const badge = /needsInput|Needs input/
    expect(taskRow).toHaveTextContent(badge)
    expect(chatRow).not.toHaveTextContent(badge)

    act(() => setAgentInputStatus(task.id))
    expect(taskRow).not.toHaveTextContent(badge)
  })

  it('marks no thread active when not on a thread route', async () => {
    vi.mocked(useParams).mockReturnValue({} as never)

    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    screen
      .getAllByTestId('thread-button')
      .forEach((button) =>
        expect(button).toHaveAttribute('data-active', 'false')
      )
  })

  it('highlights the open thread card inside a project', async () => {
    vi.mocked(useParams).mockReturnValue({ threadId: 'thread-2' } as never)

    await act(async () => {
      render(<ThreadList threads={threads} currentProjectId="project-1" />)
    })

    const activeCard = screen.getByText('Second chat').closest('a')
    const inactiveCard = screen.getByText('First chat').closest('a')

    // Selected card gets the full `bg-secondary` accent (the project's
    // selected convention); match the exact token so the base
    // `dark:bg-secondary/20` doesn't give a false positive.
    expect(activeCard?.className.split(' ')).toContain('bg-secondary')
    expect(inactiveCard?.className.split(' ')).not.toContain('bg-secondary')
  })

  it('does not hydrate messages for history rows', async () => {
    vi.mocked(useParams).mockReturnValue({} as never)

    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    // History rows render a title only, so fetching their message history would
    // be one pointless round-trip per row.
    expect(screen.queryByText(PREVIEW_TEXT)).not.toBeInTheDocument()
    expect(fetchMessages.mock.calls).toEqual([])
  })

  it('shows readable attachment names instead of serialized metadata in project previews', async () => {
    vi.mocked(useParams).mockReturnValue({} as never)
    fetchMessages.mockResolvedValue([
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: {
              value:
                'Read this file.\n\n[ATTACHED_FILES]\n- file_id: internal-42, name: qa-fixture.txt, type: txt\n[/ATTACHED_FILES]',
            },
          },
        ],
      },
    ])
    await act(async () => {
      render(<ThreadList threads={threads} currentProjectId="project-1" />)
    })
    expect(
      screen.getAllByText('Read this file. · qa-fixture.txt')
    ).toHaveLength(threads.length)
    expect(screen.queryByText(/ATTACHED_FILES|internal-42/)).toBeNull()
  })

  it('hydrates messages for project cards, which render a preview', async () => {
    vi.mocked(useParams).mockReturnValue({} as never)

    await act(async () => {
      render(<ThreadList threads={threads} currentProjectId="project-1" />)
    })

    expect(screen.getAllByText(PREVIEW_TEXT)).toHaveLength(threads.length)
    expect(fetchMessages.mock.calls.flat()).toEqual(['thread-1', 'thread-2'])
  })

  it('does not render chat type icons', async () => {
    vi.mocked(useParams).mockReturnValue({} as never)

    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    expect(
      screen.queryByLabelText('chat:threadType.chat')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByLabelText('chat:threadType.agent')
    ).not.toBeInTheDocument()
  })
})

describe('ThreadList right-click menu', () => {
  let openWindow: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useParams).mockReturnValue({} as never)
    openWindow = vi.fn().mockResolvedValue(undefined)
    modelSelection.selectedProvider = ''
    modelSelection.selectedModel = null
    seedServiceHub({
      messages: { fetchMessages: vi.fn() } as unknown as MessagesService,
      window: { openWindow } as never,
    })
  })

  // Issue #254: the row is a real <a>, so without preventDefault the embedding
  // WebView shows its own link menu — whose "Open link in new window" it then
  // silently drops.
  it('suppresses the native context menu and opens our own', async () => {
    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    const row = screen.getByText('First chat').closest('li')!
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      row.dispatchEvent(event)
    })

    expect(event.defaultPrevented).toBe(true)
  })

  it('clones the selected agent row after its saved turn is available', async () => {
    vi.mocked(useParams).mockReturnValue({ threadId: 'thread-1' } as never)
    let settle!: () => void
    cloneMenu.ready.mockReturnValue(
      new Promise<void>((done) => {
        settle = done
      })
    )
    cloneMenu.clone.mockResolvedValue('copy')
    const task = {
      ...threads[1],
      metadata: { kind: 'agent', agent: { cwd: '', sessionFile: 'session' } },
    }
    render(<ThreadList threads={[threads[0], task]} />)
    fireEvent.contextMenu(screen.getByText('Second chat').closest('li')!)
    const item = () => screen.getByText('chat:pi.cloneTask').closest('div')!
    expect(item()).toHaveAttribute('aria-disabled', 'true')
    await waitFor(() => expect(cloneMenu.ready).toHaveBeenCalledWith(task.id))
    expect(item()).toHaveAttribute('aria-disabled', 'true')
    await act(async () => settle())
    const activity = (busy: boolean) => cloneMenu.activity.dispatchEvent(
      new MessageEvent('message', { data: { id: 'thread-2', busy } })
    )
    act(() => { activity(true) })
    expect(item()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(item())
    expect(cloneMenu.clone).not.toHaveBeenCalled()
    await act(async () => { activity(false) })
    fireEvent.click(item())
    await waitFor(() =>
      expect(cloneMenu.navigate).toHaveBeenCalledWith({
        to: '/agent/$threadId',
        params: { threadId: 'copy' },
      })
    )
    expect(cloneMenu.clone).toHaveBeenCalledWith('thread-2')
  })

  it('opens the thread in its own window', async () => {
    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    const item = screen
      .getAllByText('common:openInNewWindow')[0]
      .closest('div')!
    await act(async () => {
      item.click()
    })

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/threads/thread-1',
        label: 'thread-thread-1',
      })
    )
    // Exactly one window, for the row that was clicked, titled after the
    // thread so the user can tell the windows apart.
    expect(openWindow.mock.calls).toHaveLength(1)
    expect(openWindow.mock.calls[0][0]).toMatchObject({
      url: '/threads/thread-1',
      label: 'thread-thread-1',
      title: 'First chat',
    })
  })

  // QA 2.2.29 B12: both llama.cpp providers list the same models, so the new
  // window has to be told the provider along with the model.
  it('hands the new window the selected provider with the model', async () => {
    modelSelection.selectedProvider = 'llamacpp-upstream'
    modelSelection.selectedModel = { id: 'qwen2.5-0.5b' }
    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    const item = screen
      .getAllByText('common:openInNewWindow')[0]
      .closest('div')!
    await act(async () => {
      item.click()
    })

    const url = new URL(openWindow.mock.calls[0][0].url, 'http://localhost')
    expect(url.pathname).toBe('/threads/thread-1')
    expect(JSON.parse(url.searchParams.get('threadModel') ?? '')).toEqual({
      id: 'qwen2.5-0.5b',
      provider: 'llamacpp-upstream',
    })
  })
})

describe('ThreadList pin action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useParams).mockReturnValue({} as never)
    seedServiceHub({
      messages: { fetchMessages: vi.fn() } as unknown as MessagesService,
    })
  })

  it('offers to pin an unpinned chat and to unpin a pinned one', async () => {
    await act(async () => {
      render(
        <ThreadList
          threads={[
            { id: 'thread-1', title: 'First chat', updated: 2 },
            {
              id: 'thread-2',
              title: 'Second chat',
              updated: 1,
              isFavorite: true,
            },
          ]}
        />
      )
    })

    const first = screen.getByText('First chat').closest('li')!
    const second = screen.getByText('Second chat').closest('li')!
    expect(
      first.querySelector('[aria-label="common:navigation.pinChat"]')
    ).not.toBeNull()
    expect(
      second.querySelector('[aria-label="common:navigation.unpinChat"]')
    ).not.toBeNull()
  })

  it('pins the chat the action belongs to', async () => {
    await act(async () => {
      render(<ThreadList threads={threads} />)
    })

    const row = screen.getByText('Second chat').closest('li')!
    const pin = row.querySelector<HTMLButtonElement>(
      '[aria-label="common:navigation.pinChat"]'
    )!
    expect(pin).toHaveAttribute('title', 'common:navigation.pinChat')
    await act(async () => {
      pin.click()
    })

    expect(togglePinnedThread).toHaveBeenCalledTimes(1)
    expect(togglePinnedThread).toHaveBeenCalledWith('thread-2')
  })
})
