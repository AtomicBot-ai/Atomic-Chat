import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SettingsNavigation } from '../SettingsMenu'
import { useLocation } from '@tanstack/react-router'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'

// Mock global platform constants - simulate desktop (Tauri) environment
Object.defineProperty(global, 'IS_IOS', { value: false, writable: true })
Object.defineProperty(global, 'IS_ANDROID', { value: false, writable: true })
Object.defineProperty(global, 'IS_WEB_APP', { value: false, writable: true })

vi.mock('@/lib/platform/const', () => ({
  PlatformFeatures: {
    voiceInput: true,
    mediaGeneration: true,
    hardwareMonitoring: true,
    localApiServer: true,
    httpsProxy: true,
    remoteAccess: true,
  },
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    className,
    ...props
  }: {
    children: React.ReactNode
    to: string
    params?: Record<string, string>
    className?: string
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce(
        (href, [key, value]) => href.replace(`$${key}`, value),
        to
      )}
      className={className}
      {...props}
    >
      {children}
    </a>
  ),
  useLocation: vi.fn(),
  useNavigate: () => vi.fn(),
}))

vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({ open: true }),
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/hooks/useGeneralSetting', () => ({
  useGeneralSetting: vi.fn(),
}))

const setLocation = (pathname: string) =>
  vi
    .mocked(useLocation)
    .mockReturnValue({ pathname } as ReturnType<typeof useLocation>)

describe('SettingsNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setLocation('/settings/general')
    vi.mocked(useGeneralSetting).mockImplementation(((
      selector: (state: { connectorsBadgeSeen: boolean }) => unknown
    ) => selector({ connectorsBadgeSeen: true })) as never)
  })

  it('lists the app preferences and the workspace pages', () => {
    render(<SettingsNavigation />)

    for (const label of [
      'common:general',
      'common:attachments',
      'common:interface',
      'common:keyboardShortcuts',
      'common:hardware',
      'common:settingsWindow.modelsGroup',
      'common:settingsWindow.chat',
      'common:settingsWindow.storage',
      'common:settingsWindow.about',
      'common:settingsWindow.connections',
      'common:settingsWindow.privacy',
      'common:settingsWindow.media',
      'common:voice',
      'system-monitor:title',
      'common:navigation.mcpConnectors',
      'common:skills',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('highlights Connections when a server form is opened from Settings', () => {
    setLocation('/settings/https-proxy')
    render(<SettingsNavigation />)
    expect(
      screen.getByText('common:settingsWindow.connections').closest('a')
    ).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByText('common:https_proxy')).toBeNull()
    expect(screen.queryByText('common:modelProviders')).toBeNull()
  })

  it('highlights the open page', () => {
    setLocation('/settings/hardware')
    render(<SettingsNavigation />)

    expect(screen.getByText('common:hardware').closest('a')).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.getByText('common:general').closest('a')).not.toHaveAttribute(
      'aria-current'
    )
  })

  it('keeps the connectors "New" badge until the page is seen', () => {
    vi.mocked(useGeneralSetting).mockImplementation(((
      selector: (state: { connectorsBadgeSeen: boolean }) => unknown
    ) => selector({ connectorsBadgeSeen: false })) as never)
    render(<SettingsNavigation />)

    expect(screen.getByText('common:newBadge')).toBeInTheDocument()
  })
})
