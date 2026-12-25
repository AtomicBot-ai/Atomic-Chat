import { act, render, screen } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import { PackagesPage } from '@/routes/settings/pi-packages'
import { usePiPackages } from '@/stores/pi-packages'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import i18n from '@/i18n/setup'

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: async () => [],
}))
import { seedServiceHub } from '@/test/service-hub'
vi.mock('@/containers/HeaderPage', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <header>{children}</header>
  ),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  setTheme('light')
  i18n.changeLanguage('en')
})
for (const [width, font, language] of [
  [1024, '20px', 'ru'],
  [1280, '13px', 'en'],
] as const) {
  it(`fits the package grid and installation dialog at ${width}px / ${language}`, async () => {
    seedServiceHub({})
    await page.viewport(width, 800)
    setTheme(language === 'ru' ? 'dark' : 'light')
    setFontSize(font)
    await i18n.changeLanguage(language)
    const pkg = {
      name: '@long-organization/pi-code-review-workflows-with-templates',
      description: 'Review workflows for pull requests',
      version: '1.0.0',
      downloads: 123456,
    }
    localStorage.setItem(
      'atomic-pi-package-catalog-v1',
      JSON.stringify({
        fetchedAt: Date.now(),
        index: { schemaVersion: 1, generatedAt: '2026-12-09', packages: [pkg] },
      })
    )
    usePiPackages.setState({ installed: [], loaded: true, error: undefined })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...pkg,
          keywords: ['pi-package'],
          pi: { extensions: ['index.ts'] },
        })
      )
    )
    render(
      withTranslations(
        <div className="flex h-screen">
          <aside className="w-64 shrink-0" />
          <PackagesPage scope="draft" restricted={false} back={vi.fn()} />
        </div>
      )
    )
    const row = await screen.findByRole('button', { name: /pi-code-review/ })
    expectNoHorizontalOverflow(row)
    expectNoHorizontalOverflow(screen.getByRole('main'))
    await act(async () => {
      await userEvent.click(row)
      await settle()
    })
    const dialog = screen.getByRole('dialog')
    expectNoHorizontalOverflow(dialog)
    expectNoHorizontalOverflow(document.body)
    expect(
      screen.getByRole('button', {
        name: language === 'ru' ? 'Установить' : 'Install',
      })
    ).toBeEnabled()
    await act(async () => {
      await userEvent.keyboard('{Escape}')
      await settle()
      await userEvent.click(
        screen.getByRole('button', {
          name: language === 'ru' ? 'Импорт конфигурации' : 'Import config',
        })
      )
      await settle()
    })
    expectNoHorizontalOverflow(screen.getByRole('dialog'))
    expectNoHorizontalOverflow(screen.getByRole('textbox', { name: 'JSON' }))
    expectNoHorizontalOverflow(document.body)

    await act(async () => {
      await userEvent.keyboard('{Escape}')
      usePiPackages.setState({
        installed: [
          {
            ...pkg,
            id: 'review',
            directory: 'review',
            extensions: true,
            prompts: [],
            skills: [],
            themes: false,
          },
        ],
      })
      await settle()
      await userEvent.click(
        screen.getByRole('button', { name: /pi-code-review/ })
      )
      await settle()
    })
    const remove = screen.getByRole('button', {
      name: language === 'ru' ? 'Удалить из приложения' : 'Remove from app',
    })
    expect(remove).toHaveAttribute('data-variant', 'destructive')
    expect(getComputedStyle(remove).backgroundColor).not.toBe(
      'rgba(0, 0, 0, 0)'
    )
    expectNoHorizontalOverflow(screen.getByRole('dialog'))
  })
}

it('opens an installed package from Tools, lists dependent skills before removal and returns to the draft', async () => {
  seedServiceHub({})
  await page.viewport(1024, 800)
  setFontSize('20px')
  const { ToolsHub } = await import('./ToolsHub')
  const close = vi.fn()
  const item = {
    id: 'local-pdf',
    name: 'pi-reporting',
    description: 'Review PDF reports',
    version: '1.0.0',
    directory: 'fixture',
    localSource: '/fixtures/local',
    extensions: false,
    prompts: [],
    skills: ['skills/read-report/SKILL.md'],
    themes: false,
  }
  usePiPackages.setState({ installed: [item], loaded: true, error: undefined })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')))
  render(
    withTranslations(
      <ToolsHub
        initial={{ page: 'packages', installedId: item.id }}
        scope="draft"
        onUse={vi.fn()}
        onClose={close}
      />
    )
  )
  const remove = await screen.findByRole('button', { name: 'Remove from app' })
  await settle()
  expectNoHorizontalOverflow(remove.closest('[role=dialog]')!)
  await act(async () => {
    await userEvent.click(remove)
  })
  expect(screen.getByText(/Skills · \/skill:read-report/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm removal' })).toBeEnabled()
  await act(async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  })
  await act(async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Back to task' }))
  })
  expect(close).toHaveBeenCalledOnce()
})
