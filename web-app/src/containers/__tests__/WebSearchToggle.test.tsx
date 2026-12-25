import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import common from '@/locales/en/common.json'
import { Toaster } from 'sonner'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      common[key.replace('common:', '') as keyof typeof common] ?? key,
  }),
}))

const activateMCPServer = vi.hoisted(() => vi.fn(async () => {}))
const deactivateMCPServer = vi.hoisted(() => vi.fn(async () => {}))
const getToolsWithStatus = vi.hoisted(() => vi.fn())
const updateMCPConfig = vi.hoisted(() => vi.fn(async () => {}))

const mcp = () => ({
  activateMCPServer,
  deactivateMCPServer,
  updateMCPConfig,
  getToolsWithStatus,
})

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ mcp }),
  getServiceHub: () => ({
    mcp,
    rag: () => ({ getToolNames: async () => [] }),
    events: () => ({ listen: async () => () => {} }),
  }),
}))

const currentThreadId = vi.hoisted(() => ({
  current: 'thread-1' as string | undefined,
}))

vi.mock('@/hooks/useThreads', () => ({
  useThreads: () => ({
    getCurrentThread: () =>
      currentThreadId.current ? { id: currentThreadId.current } : undefined,
  }),
}))

import { useTools } from '@/hooks/useTools'
import WebSearchToggle from '../WebSearchToggle'
import { ComposerPlusMenu } from '../ComposerPlusMenu'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useAppState } from '@/hooks/useAppState'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import { awaitMcpActivations } from '@/lib/mcp-activation'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'

const EXA = {
  command: '',
  args: [],
  env: {},
  type: 'http' as const,
  url: 'https://mcp.exa.ai/mcp',
}

const SEARCH_TOOL = {
  name: 'web_search_exa',
  server: 'exa',
  description: 'Search the web',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
}

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('WebSearchToggle', () => {
  beforeAll(() => {
    global.ResizeObserver = MockResizeObserver
  })

  beforeEach(() => {
    useAppState.setState({ tools: [SEARCH_TOOL] })
    activateMCPServer.mockImplementation(async () => {
      useAppState.getState().updateTools([SEARCH_TOOL])
    })
    vi.clearAllMocks()
    getToolsWithStatus.mockImplementation(async () => ({
      tools: useAppState.getState().tools,
      servers: [],
    }))
    currentThreadId.current = 'thread-1'
    useMCPServers.setState({ mcpServers: {} })
    useToolAvailable.setState({
      disabledTools: {},
      defaultDisabledTools: [],
      mutedServers: {},
      defaultMutedServers: [],
    })
  })

  describe('composer Add menu', () => {
    const open = async (searchSupported = true) => {
      const onAttach = vi.fn()
      const user = userEvent.setup()
      render(
        <ComposerPlusMenu
          className=""
          projectId="sample"
          threadId="route"
          initialMessage={false}
          onAttach={onAttach}
          searchSupported={searchSupported}
          chipSlot={null}
          compact={false}
          disabled={false}
          ingesting={false}
        />
      )
      await user.click(screen.getByTestId('composer-attach'))
      const search = await screen.findByRole('menuitemcheckbox', {
        name: 'chat:composer.webSearch',
      })
      return { user, search, onAttach }
    }

    it('keeps the file picker available without a search provider', async () => {
      const { search, user, onAttach } = await open()
      expect(search).toHaveAttribute('aria-disabled', 'true')
      expect(search).toHaveTextContent('chat:composer.searchNotConfigured')
      await user.click(screen.getByRole('menuitem', { name: 'chat:composer.file' }))
      expect(onAttach).toHaveBeenCalledOnce()
    })

    it('respects the selected model and the secure project policy', async () => {
      useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
      const { search } = await open(false)
      expect(search).toHaveAttribute('aria-disabled', 'true')
      expect(search).toHaveTextContent('chat:composer.searchUnsupported')
      act(() => useSecureEnvironments.setState({
        environments: { sample: { network: false, allowedMcpServers: ['exa'], folders: [] } },
      }))
      expect(search).toHaveTextContent('common:secureEnvironmentBlock.webSearchOffline')
      expect(search).toHaveAttribute('aria-checked', 'false')
      act(() => useSecureEnvironments.setState({ environments: {} }))
    })

    it('unmutes only the route thread when switching chats', async () => {
      useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
      const tools = useToolAvailable.getState()
      tools.setServerMutedForThread('route', 'exa', true)
      const { search, user } = await open()
      expect(search).toHaveAttribute('aria-checked', 'false')
      await user.click(search)
      await waitFor(() => expect(search).toHaveAttribute('aria-checked', 'true'))
      expect(tools.getMutedServersForThread('route')).not.toContain('exa')
      expect(deactivateMCPServer).not.toHaveBeenCalled()
    })
  })

  describe('in a secure project that blocks web search', () => {
    it.each([
      {
        why: 'does not allow it',
        policy: { network: true, allowedMcpServers: [] },
        reason: 'common:secureEnvironmentBlock.notAllowed',
      },
      {
        why: 'has the internet off',
        policy: { network: false, allowedMcpServers: ['exa'] },
        reason: 'common:secureEnvironmentBlock.webSearchOffline',
      },
    ])('shows it off and locked, and says why, when the project $why', async ({ policy, reason }) => {
      useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
      useSecureEnvironments.setState({
        environments: { p1: { folders: [], ...policy } },
      })
      const user = userEvent.setup()
      render(<WebSearchToggle initialMessage projectId="p1" />)
      const button = screen.getByRole('button')

      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-pressed', 'false')
      await user.hover(button.parentElement as HTMLElement)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(reason)
      await user.click(button)
      expect(activateMCPServer).not.toHaveBeenCalled()
      expect(deactivateMCPServer).not.toHaveBeenCalled()
    })
  })

  it('stays hidden when no web search server is configured', () => {
    useMCPServers.setState({
      mcpServers: { filesystem: { command: 'npx', args: [], env: {} } },
    })

    const { container } = render(<WebSearchToggle />)

    expect(container).toBeEmptyDOMElement()
  })

  describe.each(['hover', 'focus'] as const)('%s tooltip', (interaction) => {
    it.each([
      { state: 'enabled', active: true, tools: [SEARCH_TOOL], pressed: true },
      {
        state: 'disabled',
        active: false,
        tools: [SEARCH_TOOL],
        pressed: false,
      },
      { state: 'unavailable', active: true, tools: [], pressed: false },
    ])(
      'shows exactly "Web search" when $state',
      async ({ active, tools, pressed }) => {
        useMCPServers.setState({ mcpServers: { exa: { ...EXA, active } } })
        useAppState.setState({ tools })
        const user = userEvent.setup()
        render(<WebSearchToggle />)
        const button = screen.getByRole('button')

        if (interaction === 'hover') {
          await user.hover(button)
        } else {
          await user.tab()
          expect(button).toHaveFocus()
        }

        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          /^Web search$/
        )
        expect(button).toHaveAttribute('aria-pressed', String(pressed))
        if (pressed) {
          expect(button).toHaveClass('text-blue-500')
        } else {
          expect(button).not.toHaveClass('text-blue-500')
        }
      }
    )
  })

  it('does not promise search after startup fails with persisted active=true', () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    // get_tools returns no tools when the Exa handshake returns HTTP 403.
    useAppState.setState({ tools: [] })
    render(<WebSearchToggle />)
    expect(
      screen.getByRole('button', { name: common.webSearchToggleUnavailable })
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('reflects the actual discovery response after an HTTP 403 startup failure', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    getToolsWithStatus.mockResolvedValueOnce({
      tools: [],
      servers: [{ name: 'exa', status: 'error', error: 'HTTP 403 Forbidden' }],
    })
    function StartupComposer() {
      useTools()
      return <WebSearchToggle />
    }
    render(<StartupComposer />)
    expect(
      await screen.findByRole('button', {
        name: common.webSearchToggleUnavailable,
      })
    ).toHaveAttribute('aria-pressed', 'false')
    expect(useAppState.getState().tools).toEqual([])
  })

  it('retries a failed startup and shows enabled only after tools are discovered', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    useAppState.setState({ tools: [] })
    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleUnavailable })
    )
    expect(
      await screen.findByRole('button', {
        name: common.webSearchToggleEnabled,
      })
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps explaining unavailability when the retry also fails', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    useAppState.setState({ tools: [] })
    activateMCPServer.mockRejectedValueOnce(new Error('HTTP 403 Forbidden'))
    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleUnavailable })
    )
    expect(
      await screen.findByRole('button', {
        name: common.webSearchToggleUnavailable,
      })
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows one friendly message when search cannot initialize, without transport details', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    useAppState.setState({ tools: [] })
    activateMCPServer.mockRejectedValueOnce(
      new Error('rmcp::transport HTTP 403 https://mcp.exa.ai/mcp stack trace')
    )
    render(
      <>
        <Toaster />
        <WebSearchToggle />
      </>
    )
    await userEvent.click(screen.getByRole('button'))
    expect(
      await screen.findByText(
        'Web search is temporarily unavailable. Try again.'
      )
    ).toBeVisible()
    expect(document.body).not.toHaveTextContent(
      /rmcp::|HTTP 403|https:\/\/mcp.exa.ai|stack trace/
    )
  })

  it('keeps search unavailable when activation succeeds but exposes no tools', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    useAppState.setState({ tools: [] })
    activateMCPServer.mockResolvedValueOnce(undefined)
    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleDisabled })
    )
    expect(
      await screen.findByRole('button', {
        name: common.webSearchToggleUnavailable,
      })
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not report enabled when only a fetch tool was discovered', () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    useAppState.setState({ tools: [{ ...SEARCH_TOOL, name: 'web_fetch_exa' }] })
    render(<WebSearchToggle />)
    expect(
      screen.getByRole('button', { name: common.webSearchToggleUnavailable })
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('unmutes a connected server for this chat when the globe is switched on', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })
    useToolAvailable.setState({ mutedServers: { 'thread-1': ['exa'] } })
    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleDisabled })
    )
    expect(
      await screen.findByRole('button', {
        name: common.webSearchToggleEnabled,
      })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      useToolAvailable.getState().getMutedServersForThread('thread-1')
    ).toEqual([])
  })

  it('activates the server and unmutes its tools when switched on', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    useToolAvailable.setState({
      disabledTools: { 'thread-1': ['exa::web_search_exa', 'fetch::fetch'] },
    })

    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleDisabled })
    )

    await waitFor(() =>
      expect(activateMCPServer).toHaveBeenCalledWith('exa', {
        ...EXA,
        active: true,
      })
    )
    expect(useMCPServers.getState().mcpServers.exa?.active).toBe(true)
    // Only this server's tools get unmuted; the rest keep their switches.
    expect(useToolAvailable.getState().disabledTools['thread-1']).toEqual([
      'fetch::fetch',
    ])
    await screen.findByRole('button', {
      name: common.webSearchToggleEnabled,
    })
  })

  it('lets a send wait until the server is active, unmuted and has its tools', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    useToolAvailable.setState({ mutedServers: { 'thread-1': ['exa'] } })
    useAppState.setState({ tools: [] })
    let finishHandshake!: () => void
    activateMCPServer.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishHandshake = () => {
            useAppState.getState().updateTools([SEARCH_TOOL])
            resolve()
          }
        })
    )

    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleDisabled })
    )
    await waitFor(() => expect(activateMCPServer).toHaveBeenCalled())
    // A message sent now, while the globe still says "Connecting".
    const send = awaitMcpActivations().then((result) => ({
      result,
      active: useMCPServers.getState().mcpServers.exa?.active,
      muted: useToolAvailable.getState().getMutedServersForThread('thread-1'),
      tools: useAppState.getState().tools.map((tool) => tool.name),
    }))
    finishHandshake()

    expect(await send).toEqual({
      result: 'settled',
      active: true,
      muted: [],
      tools: ['web_search_exa'],
    })
  })

  it('deactivates the server when switched off', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: true } } })

    render(<WebSearchToggle />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleEnabled })
    )

    await waitFor(() => expect(deactivateMCPServer).toHaveBeenCalledWith('exa'))
    expect(activateMCPServer).not.toHaveBeenCalled()
    expect(useMCPServers.getState().mcpServers.exa?.active).toBe(false)
  })

  it('keeps the server off when activation fails', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    activateMCPServer.mockRejectedValueOnce(new Error('boom'))

    render(<WebSearchToggle />)
    await act(async () => {
      await userEvent.click(
        screen.getByRole('button', { name: common.webSearchToggleDisabled })
      )
    })

    await waitFor(() =>
      expect(useMCPServers.getState().mcpServers.exa?.active).toBe(false)
    )
  })

  it('edits the defaults instead of a thread on the index page', async () => {
    useMCPServers.setState({ mcpServers: { exa: { ...EXA, active: false } } })
    useToolAvailable.setState({
      defaultDisabledTools: ['exa::web_search_exa', 'fetch::fetch'],
    })

    render(<WebSearchToggle initialMessage />)
    await userEvent.click(
      screen.getByRole('button', { name: common.webSearchToggleDisabled })
    )

    await waitFor(() =>
      expect(useToolAvailable.getState().defaultDisabledTools).toEqual([
        'fetch::fetch',
      ])
    )
    expect(useToolAvailable.getState().disabledTools).toEqual({})
  })
})
