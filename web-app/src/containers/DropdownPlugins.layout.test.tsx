import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'

import DropdownPlugins from './DropdownPlugins'
import ProvidersAvatar from './ProvidersAvatar'
import { useAppState } from '@/hooks/useAppState'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useToolAvailable } from '@/hooks/useToolAvailable'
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
describe('Plugins connector icon geometry', () => {
  beforeEach(() => {
    seedServiceHub({})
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

  it('keeps task search and management visible while filtering a long list', async () => {
    await page.viewport(1024, 620)
    setFontSize('20px')
    const manage = vi.fn()
    const skills = Array.from({ length: 24 }, (_, i) => ({
      name: 'audio-transcribe-very-long-custom-skill-name-' + i,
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
    }))
    render(
      withTranslations(
        <div className="flex h-screen items-end p-3">
          <DropdownPlugins
            agent
            packageScope="task"
            skills={skills}
            onManage={manage}
            onSkills={vi.fn()}
            onUse={vi.fn()}
          >
            {(_, count) => <button>Tools {count}</button>}
          </DropdownPlugins>
        </div>
      )
    )
    await userEvent.click(screen.getByRole('button', { name: 'Tools 24' }))
    const input = await screen.findByRole('searchbox')
    await settle()
    expect(input).toHaveFocus()
    await userEvent.keyboard('audio')
    await settle()
    expect(input).toHaveValue('audio')
    const menu = screen.getByRole('menu')
    const footer = screen.getByText('Manage tools')
    expectNoHorizontalOverflow(menu)
    expect(footer.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      menu.getBoundingClientRect().bottom
    )
    expect(input.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    await userEvent.click(screen.getByText(/Search packages for/))
    expect(manage).toHaveBeenCalledWith({ page: 'packages', query: 'audio' })
  })

  for (const width of [1024, 1280]) {
    it(`expands Packages with the keyboard at ${width}px`, async () => {
      await page.viewport(width, 800)
      setFontSize(width === 1024 ? '20px' : '13px')
      render(
        withTranslations(
          <DropdownPlugins agent skills={[]}>
            {() => <button>Plugins</button>}
          </DropdownPlugins>
        )
      )
      await act(async () => {
        screen.getByRole('button', { name: 'Plugins' }).focus()
        await userEvent.keyboard('{ArrowDown}')
      })
      const packages = await screen.findByRole('menuitem', { name: 'Packages' })
      expect(packages).toHaveFocus()
      expect(packages).toHaveAttribute('aria-expanded', 'false')
      await act(async () => {
        await userEvent.keyboard('{Enter}')
      })
      const browse = await screen.findByRole('menuitem', {
        name: 'Browse packages',
      })
      await settle()
      expect(packages).toHaveAttribute('aria-expanded', 'true')
      expectOneLine(screen.getByText('Browse packages'))
      expectNoHorizontalOverflow(browse)
      expectNoHorizontalOverflow(screen.getByRole('menu'))
      await act(async () => {
        await userEvent.click(packages)
      })
      expect(packages).toHaveAttribute('aria-expanded', 'false')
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
