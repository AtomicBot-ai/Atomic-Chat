import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Route as ExtensionsRoute } from '../extensions'
import { SettingsCategoryContext } from '@/lib/settings-context'

vi.mock('@/containers/RenderMarkdown', () => ({
  RenderMarkdown: ({ content }: { content: string }) => (
    <div data-testid="render-markdown">{content}</div>
  ),
}))

const { listExtensions } = vi.hoisted(() => ({ listExtensions: vi.fn() }))
vi.mock('@/lib/extension', () => ({
  ExtensionManager: { getInstance: () => ({ listExtensions }) },
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/constants/routes', () => ({
  route: {
    settings: {
      extensions: '/settings/extensions',
    },
  },
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: (path: string) => (config: any) => ({
    ...config,
    component: config.component,
  }),
}))

const Component = ExtensionsRoute.component as React.ComponentType

function renderExtensions() {
  render(
    <SettingsCategoryContext.Provider value="settings:extensions.title">
      <Component />
    </SettingsCategoryContext.Provider>
  )
}

describe('Extensions Settings Route', () => {
  beforeEach(() => {
    listExtensions.mockReset()
  })

  it('explains an empty list without a second heading or empty card', () => {
    listExtensions.mockReturnValue([])
    renderExtensions()
    expect(screen.getByText('settings:extensions.empty')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(document.querySelector('.content-card')).toBeNull()
  })

  it('renders each installed extension in one group with version and description', () => {
    listExtensions.mockReturnValue([
      { name: 'one', productName: 'First', description: 'First description', version: '1.0' },
      { name: 'two', description: 'Second description', version: '2.0' },
    ])
    renderExtensions()
    expect(listExtensions).toHaveBeenCalledOnce()
    expect(document.querySelectorAll('.content-card')).toHaveLength(1)
    expect(screen.getAllByRole('group')).toHaveLength(2)
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByText('two')).toBeInTheDocument()
    expect(screen.getByText('v1.0')).toBeInTheDocument()
    expect(screen.getByText('v2.0')).toBeInTheDocument()
    expect(screen.getAllByTestId('render-markdown')).toHaveLength(2)
    expect(screen.getByText('First description')).toBeInTheDocument()
    expect(screen.getByText('Second description')).toBeInTheDocument()
    expect(screen.queryByText('settings:extensions.title')).toBeNull()
  })
})
