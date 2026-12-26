import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_FONT_SIZE,
  expectFits,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'

// Geometry only: nothing is started, configured or detected here.
vi.mock('@/hooks/useLocalApiServerControl', () => ({
  useLocalApiServerControl: () => ({
    status: 'stopped',
    isRunning: false,
    isModelLoading: false,
    isBusy: false,
    start: vi.fn(),
    stop: vi.fn(),
    toggle: vi.fn(),
    refreshStatus: vi.fn(),
  }),
}))
vi.mock('@/hooks/useServiceHub', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useServiceHub')>()),
  useServiceHub: () => ({}),
}))
vi.mock('@/lib/integration-agent-detection', () => ({
  detectIntegrationAgentsOnce: vi.fn(),
  detectIntegrationAgent: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    className,
  }: {
    children: React.ReactNode
    className?: string
  }) => <a className={className}>{children}</a>,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/api' } } }),
}))

import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useServerSetup } from '@/hooks/useServerSetup'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useLaunchStore } from '@/stores/launch-store'

import { ConnectedTools } from './ConnectedTools'
import { TryRequest } from './TryRequest'
import { ServerAgents } from './ServerAgents'
import { ServerSetupGuide } from './ServerSetupGuide'

// Reserve the rail, sidebar and horizontal page padding.
const INSETS = 60 + 256 + 32

describe('Overview setup guide and agents', () => {
  beforeEach(() => {
    useServerSetup.setState({ configuredAgents: [] })
    useLocalApiServer.setState({
      serverHost: '127.0.0.1',
      serverPort: 1337,
      apiPrefix: '/v1',
      apiKey: '',
      defaultModelLocalApiServer: null,
      lastServerModels: [],
    })
    useModelProvider.setState({
      providers: [
        {
          provider: 'llamacpp-upstream',
          active: true,
          persist: true,
          settings: [],
          models: [
            {
              id: 'unsloth/Qwen3.5-35B-A3B-Instruct-UD-Q4_K_XL-with-a-long-name',
            },
          ],
        } as unknown as ModelProvider,
      ],
    })
    useLaunchStore.setState({ installed: { 'claude-code': false } })
  })
  afterEach(() => {
    setFontSize(DEFAULT_FONT_SIZE)
    setTheme('light')
  })

  it('keeps the inline connection guide and missing app actions in the panel at Extra Large', async () => {
    setFontSize(XL_FONT_SIZE)
    useServerSetup.setState({ configuredAgents: [{ id: 'zcode', at: 1 }] })
    useLaunchStore.setState({ installed: { zcode: false } })
    render(
      withTranslations(
        <div className="management-page">
          <div className="server-page" style={{ width: 1024 - INSETS }}>
            <ConnectedTools />
          </div>
        </div>
      )
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add connection' }))
    fireEvent.click(screen.getByRole('button', { name: /Configure an agent/ }))
    const panel = screen.getByRole('region', { name: 'Connected tools' })
    await settle(panel)
    expectNoHorizontalOverflow(panel)
    for (const button of screen.getAllByRole('button'))
      expectFits(button, panel)
  })

  it.each(
    [1024, 1280].flatMap((width) =>
      (['light', 'dark'] as const).flatMap((theme) =>
        [DEFAULT_FONT_SIZE, XL_FONT_SIZE].map((fontSize) => ({
          width,
          theme,
          fontSize,
        }))
      )
    )
  )(
    'fits the endpoint, review step and agent cards at $width px / $theme / $fontSize',
    async ({ width, theme, fontSize }) => {
      setTheme(theme)
      setFontSize(fontSize)
      render(
        withTranslations(
          <div className="management-page">
            <div
              className="server-page server-page-wide"
              style={{ width: width - INSETS }}
              data-testid="page"
            >
              <TryRequest compact />
              <ServerSetupGuide
                entry={{ path: 'agent', agentId: 'claude-code' }}
              />
              <ServerAgents />
            </div>
          </div>
        )
      )
      const page = screen.getByTestId('page')
      await settle(page)

      expectNoHorizontalOverflow(page)
      const endpoint = screen.getByRole('region', { name: 'Local API server' })
      expectNoHorizontalOverflow(endpoint)
      expectFits(
        screen.getByRole('button', { name: 'Send test request' }),
        endpoint
      )
      for (const card of screen.getAllByRole('article'))
        expectNoHorizontalOverflow(card)
      const configure = screen.getByRole('button', {
        name: /Configure & start/,
      })
      expect(configure.getBoundingClientRect().height).toBeCloseTo(36, 0)
      expectFits(configure, page)
    }
  )
})
