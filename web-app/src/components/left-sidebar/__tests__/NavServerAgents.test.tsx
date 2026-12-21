import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { useServerSetup } from '@/hooks/useServerSetup'
import { useLaunchStore } from '@/stores/launch-store'
import { NavServerAgents } from '../NavServerAgents'

const { navigate, setOpen } = vi.hoisted(() => ({
  navigate: vi.fn(),
  setOpen: vi.fn(),
}))

vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({ compact: true, setOpen }),
}))
vi.mock('@/lib/integration-agent-detection', () => ({
  detectIntegrationAgentsOnce: vi.fn(),
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    hash,
  }: {
    children: React.ReactNode
    to: string
    hash: string
  }) => <a href={to + '#' + hash}>{children}</a>,
}))

beforeEach(() => {
  vi.clearAllMocks()
  useServerSetup.setState({
    configuredAgents: [],
    guide: null,
    guideActive: false,
  })
  useLaunchStore.setState({
    installed: { 'codex': true, 'claude-code': true, 'zcode': false },
    opened: {},
    connected: {},
  })
})

it('only lists configured tools that are available and links manual editors to their setup', () => {
  const { container } = render(<NavServerAgents />)
  expect(container).toBeEmptyDOMElement()
  act(() =>
    useServerSetup.setState({
      configuredAgents: [
        { id: 'vscode', at: 1 },
        { id: 'zcode', at: 2 },
      ],
    })
  )
  expect(screen.getByText('api:agents.configuredTools')).toBeVisible()
  expect(screen.getByRole('link')).toHaveAttribute('href', '/launch/#vscode')
  expect(screen.queryByText('ZCode')).not.toBeInTheDocument()
  expect(screen.queryByText('Claude Code')).not.toBeInTheDocument()
})

it('opens a configured agent in Overview and closes the compact sidebar', () => {
  useServerSetup.setState({ configuredAgents: [{ id: 'codex', at: 1 }] })
  render(<NavServerAgents />)
  fireEvent.click(screen.getByRole('button', { name: /Codex CLI/ }))
  expect(useServerSetup.getState()).toMatchObject({
    guideActive: true,
    guide: { path: 'agent', agentId: 'codex' },
  })
  expect(navigate).toHaveBeenCalledWith({ to: '/api/' })
  expect(setOpen).toHaveBeenCalledWith(false)
})
