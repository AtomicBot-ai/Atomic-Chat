import { useChatMode } from '@/lib/pi/navigation'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { useThreads } from '@/hooks/useThreads'
import ConversationHeader from '@/components/ConversationHeader'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocation } from '@tanstack/react-router'
import { LeftSidebar } from '..'

const desktop = vi.hoisted(() => ({ enabled: true }))
vi.mock('@/constants/integrations', () => ({
  currentDesktopPlatform: () => (desktop.enabled ? 'macos' : null),
}))

const navigate = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    search,
    params,
    ...props
  }: {
    'children': React.ReactNode
    'to': string
    'params'?: { threadId: string }
    'search'?: Record<string, unknown>
    'aria-current'?: string
  }) => (
    <a
      href={
        params?.threadId
          ? to.replace('$threadId', encodeURIComponent(params.threadId))
          : to
      }
      data-search={search ? JSON.stringify(search) : undefined}
      {...props}
    >
      {children}
    </a>
  ),
  useLocation: vi.fn(),
  useNavigate: () => navigate,
}))

const sidebar = vi.hoisted(() => ({
  setOpen: vi.fn(),
  setOpenMobile: vi.fn(),
}))

vi.mock('@/components/ui/sidebar', () => ({
  Sidebar: ({ children }: { children: React.ReactNode }) => (
    <aside>{children}</aside>
  ),
  SidebarContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-content">{children}</div>
  ),
  SidebarHeader: ({ children }: { children: React.ReactNode }) => (
    <header>{children}</header>
  ),
  SidebarTrigger: (props: { 'aria-label'?: string }) => (
    <button type="button" {...props} />
  ),
  SidebarRail: () => null,
  SidebarFooter: () => null,
  SidebarMenu: ({ children }: { children: React.ReactNode }) => (
    <ul>{children}</ul>
  ),
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) => (
    <li>{children}</li>
  ),
  SidebarMenuButton: ({
    children,
    isActive,
    asChild: _asChild,
    ...props
  }: {
    children: React.ReactNode
    isActive?: boolean
    asChild?: boolean
  }) => (
    <div data-active={String(Boolean(isActive))} {...props}>
      {children}
    </div>
  ),
  useSidebar: () => ({
    open: true,
    openMobile: false,
    isMobile: false,
    ...sidebar,
  }),
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: React.ReactNode }) => children,
  PopoverContent: () => null,
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ opener: () => ({ open: vi.fn() }) }),
}))

const badges = vi.hoisted(() => ({
  integrationsBadgeSeen: true,
  connectorsBadgeSeen: true,
}))
vi.mock('@/hooks/useGeneralSetting', () => ({
  useGeneralSetting: (selector: (state: typeof badges) => unknown) =>
    selector(badges),
}))

const addFolder = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useThreadManagement', () => ({
  useThreadManagement: () => ({ addFolder }),
}))

vi.mock('../NavPinned', () => ({
  NavPinned: () => <section aria-label="pinned" />,
}))
vi.mock('../NavProjects', () => ({
  NavProjects: ({ onCreate }: { onCreate: () => void }) => (
    <button type="button" onClick={onCreate}>
      common:projects.new
    </button>
  ),
}))
vi.mock('../NavChats', () => ({
  NavChats: () => <section aria-label="recents" />,
}))
vi.mock('../NavServerAgents', () => ({
  NavServerAgents: () => <section aria-label="agents" />,
}))
vi.mock('@/containers/ServerControlPanel', () => ({
  ServerControlPanel: () => <section aria-label="server control" />,
}))
vi.mock('@/containers/SettingsMenu', () => ({
  SettingsNavigation: () => <section aria-label="settings navigation" />,
}))
vi.mock('@/containers/dialogs/SearchDialog', () => ({
  SearchDialog: () => null,
}))

const projectDialog = vi.hoisted(() => ({
  onSave: undefined as
    | undefined
    | ((name: string, assistantId?: string) => Promise<string>),
}))
vi.mock('@/containers/dialogs/AddProjectDialog', () => ({
  default: ({
    onSave,
  }: {
    onSave: (name: string, assistantId?: string) => Promise<string>
  }) => {
    projectDialog.onSave = onSave
    return null
  },
}))

// Feature flags are flipped per test so gated and ungated rows are both
// checked from one file.
const platform = vi.hoisted(() => ({
  mediaGeneration: true,
  audioGeneration: false,
  localApiServer: true,
  httpsProxy: true,
  // The rail's account item has its own suite (NavigationRail.test.tsx).
  accounts: false,
}))
vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    PlatformFeatures: new Proxy(actual.PlatformFeatures, {
      get: (target, key) =>
        key in platform
          ? platform[key as keyof typeof platform]
          : target[key as keyof typeof target],
    }),
  }
})

const at = (pathname: string, search: Record<string, unknown> = {}) =>
  vi
    .mocked(useLocation)
    .mockReturnValue({ pathname, search } as ReturnType<typeof useLocation>)

const rowFor = (label: string) =>
  within(screen.getByTestId('sidebar-content'))
    .getByText(label)
    .closest('[data-active]')

describe('LeftSidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatMode.setState({
      mode: 'chat',
      threadId: undefined,
      otherThreadId: undefined,
    })
    desktop.enabled = true
    platform.mediaGeneration = true
    platform.audioGeneration = false
    platform.localApiServer = true
    platform.httpsProxy = true
    badges.integrationsBadgeSeen = true
    at('/')
  })

  describe('navigation rail', () => {
    it.each([
      ['agent', '/agent'],
      ['chat', '/'],
    ] as const)(
      'returns from settings to the selected %s mode',
      (mode, home) => {
        useChatMode.getState().select(mode)
        at('/settings/general')
        render(<LeftSidebar />)

        expect(
          screen.getByRole('link', { name: `chat:pi.${mode}` })
        ).toHaveAttribute('href', home)
      }
    )

    it.each([
      ['agent', '/agent'],
      ['chat', '/threads'],
    ] as const)(
      'reopens the last %s thread directly from settings',
      (mode, prefix) => {
        const thread = {
          id: 'selected',
          title: 'Selected',
          updated: 1,
          metadata: { kind: mode },
        }
        useThreads.setState({ threads: { selected: thread } })
        const conversation = render(
          <ConversationHeader mode={mode} threadId="previous" />
        )
        conversation.rerender(
          <ConversationHeader mode={mode} threadId={thread.id} />
        )
        conversation.unmount()
        at('/settings/general')
        render(<LeftSidebar />)

        const workspace = screen.getByRole('link', {
          name: `chat:pi.${mode}`,
        })
        expect(workspace).toHaveAttribute('href', prefix + '/selected')
        act(() => useThreads.setState({ threads: {} }))
        expect(workspace).toHaveAttribute(
          'href',
          mode === 'agent' ? '/agent' : '/'
        )
      }
    )

    it('links to both start pages and highlights only the active mode', () => {
      useChatMode.getState().select('agent')
      at('/agent')
      render(<LeftSidebar />)
      const chat = screen.getByTestId('rail-chat')
      const agent = screen.getByTestId('rail-agent')
      expect(chat).toHaveAttribute('href', '/')
      expect(chat).not.toHaveAttribute('aria-current')
      expect(agent).toHaveAttribute('href', '/agent')
      expect(agent).toHaveAttribute('aria-current', 'page')
    })

    it('keeps a separate thread for each tab and forgets a deleted task', () => {
      const chat = { id: 'notes', title: 'Notes', updated: 1 }
      const task = {
        id: 'review',
        title: 'Review',
        updated: 2,
        metadata: { kind: 'agent' },
      }
      useThreads.setState({ threads: { notes: chat, review: task } })
      const { select } = useChatMode.getState()
      select('chat', chat.id)
      select('agent', task.id)
      render(<LeftSidebar />)
      const chatLink = screen.getByTestId('rail-chat')
      const agentLink = screen.getByTestId('rail-agent')
      expect(chatLink).toHaveAttribute('href', '/threads/notes')
      expect(agentLink).toHaveAttribute('href', '/agent/review')
      act(() => select('chat', chat.id))
      expect(agentLink).toHaveAttribute('href', '/agent/review')
      act(() => useThreads.setState({ threads: { notes: chat } }))
      expect(agentLink).toHaveAttribute('href', '/agent')
      act(() => select('chat'))
      expect(chatLink).toHaveAttribute('href', '/')
    })

    it('keeps the project composer open when changing rail tabs', () => {
      at('/project/notes', { view: 'new', mode: 'agent' })
      useChatMode.getState().select('agent')
      render(<LeftSidebar />)
      const chat = screen.getByTestId('rail-chat')
      const agent = screen.getByTestId('rail-agent')
      expect(chat).toHaveAttribute('href', '/project/notes')
      expect(chat).toHaveAttribute(
        'data-search',
        JSON.stringify({ view: 'new' })
      )
      expect(agent).toHaveAttribute('href', '/project/notes')
      expect(agent).toHaveAttribute(
        'data-search',
        JSON.stringify({ view: 'new', mode: 'agent' })
      )
    })

    it('omits the agent entry on unsupported platforms', () => {
      desktop.enabled = false
      render(<LeftSidebar />)
      expect(screen.queryByTestId('rail-agent')).toBeNull()
      expect(screen.getByTestId('rail-chat')).toHaveAttribute('href', '/')
    })

    it('offers the desktop sections and marks the current one', () => {
      at('/hub/')
      render(<LeftSidebar />)

      const rail = screen.getByRole('navigation', {
        name: 'common:navigation.primary',
      })
      const links = within(rail).getAllByRole('link')
      expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
        'chat:pi.chat',
        'chat:pi.agent',
        'common:navigation.server',
        'common:navigation.modelsHub',
        'common:settings',
      ])
      expect(
        within(rail).getByRole('link', { name: 'common:navigation.modelsHub' })
      ).toHaveAttribute('aria-current', 'page')
      expect(
        within(rail).getByRole('link', { name: 'chat:pi.chat' })
      ).not.toHaveAttribute('aria-current')
    })

    it('opens the sidebar when a section is picked', () => {
      render(<LeftSidebar />)

      const server = screen.getByRole('link', {
        name: 'common:navigation.server',
      })
      expect(server).toHaveAttribute('href', '/api/')
      server.click()

      expect(sidebar.setOpen).toHaveBeenCalledWith(true)
    })
  })

  describe('Workspace', () => {
    it('lists new chat, media, pins, projects and recents', () => {
      render(<LeftSidebar />)

      expect(
        screen.getByRole('img', { name: 'Atomic Chat' })
      ).toHaveAttribute('src', '/images/atomic-chat-sidebar-logo.svg')
      expect(screen.getByText('common:newChat')).toBeInTheDocument()
      expect(screen.getByTestId('images-link')).toHaveAttribute(
        'href',
        '/images/'
      )
      expect(screen.getByTestId('videos-link')).toHaveAttribute(
        'href',
        '/videos/'
      )
      expect(screen.getByLabelText('pinned')).toBeInTheDocument()
      expect(screen.getByLabelText('recents')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'common:navigation.searchChats' })
      ).toBeInTheDocument()
    })

    it('opens chat search from the title bar', () => {
      render(<LeftSidebar />)
      const search = screen.getByRole('button', {
        name: 'common:navigation.searchChats',
      })
      expect(search.closest('[data-window-titlebar]')).not.toBeNull()
      act(() => search.click())
      expect(useSearchDialog.getState().open).toBe(true)
      act(() => useSearchDialog.getState().setOpen(false))
    })

    it('hides Images and Video without local media generation', () => {
      platform.mediaGeneration = false
      render(<LeftSidebar />)

      expect(screen.queryByTestId('images-link')).not.toBeInTheDocument()
      expect(screen.queryByTestId('videos-link')).not.toBeInTheDocument()
    })

    it('lists Audios only where audio generation is on (dev builds)', () => {
      render(<LeftSidebar />)
      expect(screen.queryByTestId('audios-link')).not.toBeInTheDocument()
      cleanup()

      platform.audioGeneration = true
      at('/audios/')
      render(<LeftSidebar />)
      expect(screen.getByTestId('audios-link')).toHaveAttribute(
        'href',
        '/audios/'
      )
      expect(rowFor('common:audios')).toHaveAttribute('data-active', 'true')
    })

    it('highlights Images on any image workflow', () => {
      at('/images/create')
      render(<LeftSidebar />)

      expect(rowFor('common:images')).toHaveAttribute('data-active', 'true')
    })

    it.each(['chat', 'agent'] as const)(
      'creates and opens a shared project in %s',
      async (mode) => {
        useChatMode.getState().select(mode)
        addFolder.mockResolvedValue({ id: 'p-42' })
        render(<LeftSidebar />)

        expect(
          screen.getByText(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')
        ).toBeInTheDocument()
        expect(
          screen.getByRole('button', { name: 'common:projects.new' })
        ).toBeInTheDocument()
        await expect(projectDialog.onSave?.('Research')).resolves.toBe('p-42')
        expect(navigate).toHaveBeenCalledWith({
          to: '/project/$projectId',
          params: { projectId: 'p-42' },
          search: mode === 'agent' ? { mode } : {},
        })
      }
    )
  })

  describe('Server', () => {
    it('shows the control panel, its pages and the agents', () => {
      at('/api/')
      render(<LeftSidebar />)

      expect(screen.getByLabelText('server control')).toBeInTheDocument()
      expect(rowFor('common:navigation.overview')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(
        screen.getByText('common:navigation.activity').closest('a')
      ).toHaveAttribute('href', '/api/activity')
      // All integrations lives on Overview now, not in the sidebar.
      expect(screen.queryByText('common:launch')).not.toBeInTheDocument()
      expect(
        screen.getByText('common:navigation.configuration').closest('a')
      ).toHaveAttribute('href', '/settings/local-api-server')
      expect(
        screen.getByText('common:navigation.remoteAccess').closest('a')
      ).toHaveAttribute('href', '/settings/remote-lan')
      expect(
        screen.getByText('common:https_proxy').closest('a')
      ).toHaveAttribute('href', '/settings/https-proxy')
      expect(screen.getByLabelText('agents')).toBeInTheDocument()
    })

    it('highlights Activity, not Overview, below /api', () => {
      at('/api/activity')
      render(<LeftSidebar />)

      expect(rowFor('common:navigation.activity')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:navigation.overview')).toHaveAttribute(
        'data-active',
        'false'
      )
    })

    it('highlights Remote access on its own page', () => {
      at('/settings/remote-lan')
      render(<LeftSidebar />)

      expect(rowFor('common:navigation.remoteAccess')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:navigation.overview')).toHaveAttribute(
        'data-active',
        'false'
      )
    })

    it('drops the panel, the server pages and the proxy where they do not exist', () => {
      platform.localApiServer = false
      platform.httpsProxy = false
      at('/api/')
      render(<LeftSidebar />)

      expect(screen.queryByLabelText('server control')).not.toBeInTheDocument()
      expect(
        screen.queryByText('common:navigation.configuration')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('common:navigation.remoteAccess')
      ).not.toBeInTheDocument()
      expect(screen.queryByText('common:https_proxy')).not.toBeInTheDocument()
    })
  })

  describe('Models Hub', () => {
    it('links Downloads and Custom Endpoint to their own pages', () => {
      at('/hub/')
      render(<LeftSidebar />)

      const downloads = screen.getByText('common:downloads').closest('a')
      expect(downloads).toHaveAttribute('href', '/downloads')
      expect(downloads).not.toHaveAttribute('data-search')
      const custom = screen
        .getByText('common:navigation.customEndpoint')
        .closest('a')
      expect(custom).toHaveAttribute('href', '/endpoints/')
      expect(custom).not.toHaveAttribute('data-search')
    })

    it('lists the inference engines as one row, not one per engine', () => {
      at('/hub/')
      render(<LeftSidebar />)

      expect(
        screen.getByText('common:navigation.inferenceEngines').closest('a')
      ).toHaveAttribute('href', '/settings/providers')
      expect(screen.queryByText('common:media')).not.toBeInTheDocument()
      expect(screen.queryByText('common:voice')).not.toBeInTheDocument()
    })

    it.each([
      '/settings/providers',
      '/settings/providers/llamacpp-upstream',
      '/settings/media',
      '/settings/voice',
    ])('highlights Inference engines on %s', (pathname) => {
      at(pathname)
      render(<LeftSidebar />)

      expect(rowFor('common:navigation.inferenceEngines')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:navigation.localModels')).toHaveAttribute(
        'data-active',
        'false'
      )
    })

    it('highlights Downloads on its page and Local models on the Hub', () => {
      at('/downloads')
      const { unmount } = render(<LeftSidebar />)
      expect(rowFor('common:downloads')).toHaveAttribute('data-active', 'true')
      expect(rowFor('common:navigation.localModels')).toHaveAttribute(
        'data-active',
        'false'
      )
      unmount()

      // The Hub's installed filter is the Hub, not the Downloads page.
      at('/hub/', { installed: true })
      render(<LeftSidebar />)
      expect(rowFor('common:navigation.localModels')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:downloads')).toHaveAttribute('data-active', 'false')
    })

    it('highlights Custom Endpoint on its own page, apart from Cloud providers', () => {
      at('/endpoints/', { provider: 'ollama' })
      const { unmount } = render(<LeftSidebar />)
      expect(rowFor('common:navigation.customEndpoint')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:navigation.cloudProviders')).toHaveAttribute(
        'data-active',
        'false'
      )
      unmount()

      at('/cloud/', { provider: 'openai' })
      render(<LeftSidebar />)
      expect(rowFor('common:navigation.cloudProviders')).toHaveAttribute(
        'data-active',
        'true'
      )
      expect(rowFor('common:navigation.customEndpoint')).toHaveAttribute(
        'data-active',
        'false'
      )
    })
  })

  it.each(['/settings/account', '/settings/account/remote'])(
    'keeps the settings sidebar on %s',
    (path) => {
      at(path)
      render(<LeftSidebar />)
      expect(screen.getByLabelText('settings navigation')).toBeInTheDocument()
    }
  )

  describe('Settings', () => {
    it('shows the settings navigation', () => {
      at('/settings/general')
      render(<LeftSidebar />)

      expect(screen.getByLabelText('settings navigation')).toBeInTheDocument()
    })
  })
})
