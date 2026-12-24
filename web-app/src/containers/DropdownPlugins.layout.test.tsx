import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'

import DropdownPlugins from './DropdownPlugins'
import ProvidersAvatar from './ProvidersAvatar'
import { useAppState } from '@/hooks/useAppState'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import { usePackageSelection, usePiPackages } from '@/stores/pi-packages'
import { seedServiceHub } from '@/test/service-hub'
import {
  expectNoHorizontalOverflow,
  expectOneLine,
  expectVerticallyCentered,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/hooks/useThreads', () => ({
  useThreads: () => ({ getCurrentThread: () => undefined }),
}))
vi.mock('@/hooks/useMCPServerStatuses', () => ({
  useMCPServerStatuses: () => ({ statusByName: new Map() }),
}))

// Keep the real dropdown, connector icons and images. Only backend state is
// supplied here; Chromium measures the same clipping layers the menu ships.
describe('Composer Tools menu', () => {
  beforeEach(() => {
    seedServiceHub({})
    usePiPackages.setState({ installed: [] })
    usePackageSelection.setState({ installedIds: [], byChat: {} })
    useAppState.setState({ tools: [] })
    useGeneralSetting.setState({ agentModeEnabled: false })
    useToolAvailable.setState({
      defaultMutedServers: [],
      defaultDisabledTools: [],
    })
    useMCPServers.setState({
      mcpServers: {
        'exa': { command: '', args: [], env: {}, active: true },
        'notion': { command: '', args: [], env: {}, active: false },
        'my-tools': { command: 'npx', args: [], env: {}, active: false },
      },
    })
  })

  const makeSkill = (name: string) => ({
    name,
    description: 'Transcribe speech',
    enabled: true,
    compatible: true,
    reserved: false,
    error: null,
    dangerous: false,
    requiresTools: [],
    requiresScripts: [],
    unavailableReasons: [],
    platforms: null,
    version: '1',
  })

  const click = (element: HTMLElement) =>
    act(async () => {
      await userEvent.click(element)
    })
  const press = (keys: string) =>
    act(async () => {
      await userEvent.keyboard(keys)
    })

  it('keeps installed packages separate from skills and MCP tools', async () => {
    await page.viewport(1280, 800)
    setTheme('dark')
    const manage = vi.fn()
    const pkg = {
      id: 'reports',
      name: 'Report builder',
      description: 'Create reports from spreadsheets',
      version: '1.0',
      directory: 'reports',
      skills: ['summarize-data'],
      prompts: [],
      extensions: false,
      themes: false,
    }
    usePiPackages.setState({ installed: [pkg] })
    usePackageSelection.setState({ installedIds: [pkg.id] })
    useAppState.setState({
      tools: [
        {
          server: 'exa',
          name: 'web_search_exa',
          description: 'Search',
          inputSchema: {},
        },
      ],
    })
    const skills = [
      'apple-calendar',
      'apple-notes',
      'apple-reminders',
      'audio-transcribe',
      'github',
      'pdf',
      'xlsx',
    ].map((name) => ({ ...makeSkill(name), reserved: true }))
    render(
      withTranslations(
        <div className="flex h-screen items-end p-12">
          <DropdownPlugins
            agent
            skills={skills}
            packageScope="task"
            onManage={manage}
            onToggleSkill={vi.fn()}
            onUse={vi.fn()}
          >
            {(_, count, summary) => (
              <button aria-description={summary}>Tools {count}</button>
            )}
          </DropdownPlugins>
        </div>
      )
    )
    const trigger = screen.getByRole('button', { name: 'Tools 9' })
    expect(trigger).toHaveAttribute(
      'aria-description',
      'Skills 7 · Connectors 1 · Packages 1'
    )
    await click(trigger)
    const menu = await screen.findByRole('menu')
    await act(settle)
    expect(screen.getByText('7 on')).toBeVisible()
    expect(screen.getAllByText('1 on')).toHaveLength(2)
    for (const section of ['Skills', 'Connectors', 'Packages']) {
      await click(screen.getByText(section))
      await act(settle)
      expectNoHorizontalOverflow(menu)
      if (section === 'Skills') {
        expect(screen.getByText('Find a free hour tomorrow')).toBeVisible()
        await press('tomorrow')
        expect(screen.getByText('/apple-calendar')).toBeVisible()
        expect(screen.queryByText('/apple-notes')).toBeNull()
      }
      if (section !== 'Packages') {
        expect(screen.queryByText(pkg.name)).toBeNull()
        await click(screen.getByRole('menuitem', { name: 'Back' }))
        await act(settle)
      }
    }
    const toggle = screen.getByRole('switch', { name: pkg.name })
    expect(toggle).toBeChecked()
    await click(toggle)
    expect(usePackageSelection.getState().byChat.task).toEqual([])
    expect(usePackageSelection.getState().installedIds).toEqual([pkg.id])
    expect(manage).not.toHaveBeenCalled()
    await click(screen.getByText(pkg.name))
    expect(manage).toHaveBeenCalledWith({
      page: 'packages',
      installedId: pkg.id,
      query: pkg.name,
    })
  })

  it('aligns running and stopped MCP switches and confirms app activation', async () => {
    await page.viewport(1024, 700)
    setTheme('dark')
    setFontSize('20px')
    const off = { command: '', args: [], env: {}, active: false }
    useMCPServers.setState({
      mcpServers: {
        'exa': { ...off, active: true },
        'fetch': { ...off, active: true },
        'linear': { ...off, type: 'http', url: 'https://mcp.linear.app/mcp' },
        'sequential-thinking': { ...off, command: 'npx' },
      },
    })
    useAppState.setState({
      tools: ['exa', 'fetch'].map((server) => ({
        server,
        name: server,
        description: server,
        inputSchema: {},
      })),
    })
    render(
      withTranslations(
        <div className="flex h-screen items-end p-12">
          <DropdownPlugins
            agent
            skills={[]}
            packageScope="task"
            onManage={vi.fn()}
          >
            {(_, count) => <button>Tools {count}</button>}
          </DropdownPlugins>
        </div>
      )
    )
    await click(screen.getByRole('button', { name: 'Tools 2' }))
    await click(await screen.findByText('Connectors'))
    await act(settle)
    const menu = screen.getByRole('menu')
    expectNoHorizontalOverflow(menu)
    const switches = screen.getAllByRole('switch')
    expect(switches.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
      'false',
    ])
    expect(
      new Set(switches.map((item) => item.getBoundingClientRect().right)).size
    ).toBe(1)
    expect(screen.queryByText(/^(Re)?[Cc]onnect$/)).toBeNull()
    expect(screen.getByTestId('connector-cost-fetch')).toHaveTextContent(
      /^1 tool$/
    )
    await click(screen.getByRole('switch', { name: 'sequential-thinking' }))
    const dialog = await screen.findByRole('dialog')
    await act(settle)
    expectNoHorizontalOverflow(dialog)
    expect(screen.getByText('Turn on sequential-thinking?')).toBeVisible()
    await click(screen.getByText('Cancel'))
    await act(settle)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(
      useMCPServers.getState().mcpServers['sequential-thinking'].active
    ).toBe(false)
  })

  it('keeps task search and management visible while filtering a long list', async () => {
    await page.viewport(1024, 620)
    setFontSize('20px')
    const manage = vi.fn()
    const skills = Array.from({ length: 24 }, (_, i) =>
      makeSkill('audio-transcribe-very-long-custom-skill-name-' + i)
    )
    render(
      withTranslations(
        <div className="flex h-screen items-end p-3">
          <DropdownPlugins
            agent
            packageScope="task"
            skills={skills}
            onManage={manage}
            onUse={vi.fn()}
          >
            {(_, count) => <button>Tools {count}</button>}
          </DropdownPlugins>
        </div>
      )
    )
    await click(screen.getByRole('button', { name: 'Tools 24' }))
    const input = await screen.findByRole('searchbox')
    await act(settle)
    expect(input).toHaveFocus()
    const menu = screen.getByRole('menu')
    const skillsRow = screen.getByRole('menuitem', { name: /^Skills/ })
    const packagesRow = screen.getByRole('menuitem', { name: /Packages/ })
    expect(packagesRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      menu.getBoundingClientRect().bottom
    )
    expect(screen.queryByRole('switch')).toBeNull()
    await click(skillsRow)
    await act(settle)
    expect(screen.getAllByRole('switch')).toHaveLength(24)
    expect(input).toHaveFocus()
    await press('audio')
    await act(settle)
    expect(input).toHaveValue('audio')
    const footer = screen.getByText('Manage skills')
    expectNoHorizontalOverflow(menu)
    expect(footer.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      menu.getBoundingClientRect().bottom
    )
    expect(input.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    expect(screen.queryByText(/Search packages for/)).toBeNull()
    await click(footer)
    expect(manage).toHaveBeenCalledWith({ page: 'skills', query: 'audio' })
  })

  for (const width of [1024, 1280]) {
    it(`navigates between sections with the keyboard at ${width}px`, async () => {
      await page.viewport(width, 800)
      setFontSize(width === 1024 ? '20px' : '16px')
      setTheme(width === 1024 ? 'dark' : 'light')
      const manage = vi.fn()
      render(
        withTranslations(
          <div className="flex h-screen items-end p-3">
            <DropdownPlugins
              agent
              skills={[]}
              packageScope="task"
              onManage={manage}
            >
              {() => <button>Tools</button>}
            </DropdownPlugins>
          </div>
        )
      )
      screen.getByRole('button', { name: 'Tools' }).focus()
      await press('{ArrowDown}')
      const menu = await screen.findByRole('menu')
      await act(settle)
      expect(screen.getByRole('searchbox')).toHaveFocus()
      expectNoHorizontalOverflow(menu)
      for (const label of ['Skills', 'Connectors', 'Packages']) {
        const row = screen.getByText(label)
        expectOneLine(row)
        expect(row.getBoundingClientRect().bottom).toBeLessThan(
          menu.getBoundingClientRect().bottom
        )
      }
      await press('{ArrowDown}')
      await act(settle)
      expect(screen.getByRole('menuitem', { name: /^Skills/ })).toHaveFocus()
      await press('{ArrowDown}')
      await act(settle)
      expect(
        screen.getByRole('menuitem', { name: /^Connectors/ })
      ).toHaveFocus()
      await press('{Enter}')
      await act(settle)
      expect(
        screen.getByRole('searchbox', { name: 'Search connectors' })
      ).toHaveFocus()
      expect(screen.getByText('Manage connectors')).toBeVisible()
      expect(screen.getByText('Exa')).toBeVisible()
      expect(screen.queryByText('Browse packages')).toBeNull()
      expectNoHorizontalOverflow(menu)
      await press('{Escape}')
      await act(settle)
      expect(
        screen.getByRole('searchbox', { name: 'Search tools' })
      ).toHaveFocus()
      await click(screen.getByText('Packages'))
      await act(settle)
      expect(screen.getByText('No packages installed')).toBeVisible()
      expectOneLine(screen.getByText('Browse packages'))
      expectNoHorizontalOverflow(menu)
      await press('audio')
      await click(screen.getByText(/Search packages for/))
      expect(manage).toHaveBeenCalledWith({ page: 'packages', query: 'audio' })
    })

    for (const font of ['16px', '20px']) {
      for (const theme of ['light', 'dark'] as const) {
        it(`${width}px / ${font} / ${theme}: keeps connector tiles square with modest corners`, async () => {
          await page.viewport(width, 800)
          setFontSize(font)
          setTheme(theme)
          render(
            withTranslations(
              <div className="flex h-screen">
                <aside className="w-64 shrink-0" aria-label="Sidebar" />
                <main className="flex min-w-0 flex-1 items-end justify-end p-4">
                  <div data-testid="model-avatar">
                    <ProvidersAvatar
                      provider={{ provider: 'openai' } as ProviderObject}
                      className="size-8"
                    />
                  </div>
                  <DropdownPlugins initialMessage>
                    {() => <button>Plugins</button>}
                  </DropdownPlugins>
                </main>
              </div>
            )
          )
          await act(async () => {
            await userEvent.click(
              screen.getByRole('button', { name: 'Plugins' })
            )
          })
          const menu = await screen.findByRole('menu')
          await act(async () => {
            await settle()
          })

          expect(menu).toHaveClass('w-72', 'min-w-72', 'composer-menu')
          expect(menu.querySelector('.atomic-menu-callout-frame')).toBeVisible()
          expect(
            menu
              .querySelector('.atomic-menu-callout-frame path')
              ?.getAttribute('d')
          ).toBeTruthy()
          for (const gap of menu.querySelectorAll(
            '[data-slot="drop-drawer-separator"]'
          )) {
            expect(getComputedStyle(gap).backgroundColor).toBe(
              'rgba(0, 0, 0, 0)'
            )
          }
          const scroller = menu.querySelector<HTMLElement>('.max-h-72')!
          expect(scroller).toHaveClass(
            'overflow-y-auto',
            'overflow-x-hidden',
            '[scrollbar-gutter:stable]'
          )

          for (const key of ['exa', 'notion', 'my-tools']) {
            const slot = screen.getByTestId(`connector-mark-${key}`)
            const tile = slot.firstElementChild!
            for (const layer of [slot, tile]) {
              const box = layer.getBoundingClientRect()
              expect(box.width).toBeCloseTo(32, 1)
              expect(box.height).toBeCloseTo(32, 1)
              const style = getComputedStyle(layer)
              expect(style.overflow).toBe('hidden')
              for (const radius of [
                style.borderTopLeftRadius,
                style.borderTopRightRadius,
                style.borderBottomLeftRadius,
                style.borderBottomRightRadius,
              ]) {
                expect(parseFloat(radius)).toBe(8)
                expect(parseFloat(radius)).toBeLessThan(box.width / 2)
              }
            }
            expectVerticallyCentered(slot, slot.nextElementSibling!)
          }

          for (const [key, background] of [
            ['exa', 'rgb(23, 65, 246)'],
            ['notion', 'rgb(255, 255, 255)'],
          ]) {
            const tile = screen.getByTestId(
              `connector-mark-${key}`
            ).firstElementChild!
            expect(getComputedStyle(tile).backgroundColor).toBe(background)
            const logo = tile.querySelector('img')!
            await logo.decode()
            expect(logo.getAttribute('src')).toBe(
              `/images/connectors/${key}.svg`
            )
            expect(getComputedStyle(logo).objectFit).toBe('contain')
            expect(logo.naturalWidth).toBeGreaterThan(0)
            expect(logo.getBoundingClientRect().width).toBe(32)
            expect(logo.getBoundingClientRect().height).toBe(32)
          }
          expect(
            screen.getByTestId('connector-mark-my-tools').textContent
          ).toBe('m')
          // Circular model/provider avatars still use their existing shape.
          const avatar = screen.getByTestId('model-avatar').firstElementChild!
          expect(
            parseFloat(getComputedStyle(avatar).borderTopLeftRadius)
          ).toBeGreaterThanOrEqual(16)
          expectNoHorizontalOverflow(menu)
          expectNoHorizontalOverflow(document.body)
        })
      }
    }
  }
})
