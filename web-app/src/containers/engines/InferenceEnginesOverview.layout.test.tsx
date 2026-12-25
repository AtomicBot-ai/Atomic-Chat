import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { describe, expect, it, vi } from 'vitest'

import { useModelProvider } from '@/hooks/useModelProvider'
import i18n from '@/i18n/setup'
import type { EngineId, EngineVersions } from '@/services/engines/types'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectFits,
  expectNoHorizontalOverflow,
  expectOneLine,
  expectSameHeight,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'

import { InferenceEnginesOverview } from './InferenceEnginesOverview'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    params: _params,
    ...props
  }: {
    children: React.ReactNode
    to: string
    params?: unknown
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

// The registry normally refreshes on import. The fixtures below own the list.
vi.mock('@/services/provider-registry', () => ({
  getCachedManifest: () => null,
  getProvidersOrFallback: async () => ({
    providers: [],
    source: 'baseline',
    fetchedAt: null,
    manifestUpdatedAt: null,
    error: null,
  }),
}))

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    providers: () => ({ getProviders: async () => [] }),
  }),
  getServiceHub: () => ({}),
  isServiceHubInitialized: () => false,
}))

// The panels have layout tests of their own; here they stand in with a block
// as wide as their column allows.
vi.mock('@/containers/images/MediaSettingsPanel', () => ({
  MediaSettingsPanel: () => (
    <div data-testid="media-settings-panel" className="h-40 w-full" />
  ),
}))
vi.mock('@/containers/VoiceSettingsPanel', () => ({
  VoiceSettingsPanel: () => (
    <div data-testid="voice-settings-panel" className="h-40 w-full" />
  ),
}))
// Keep the real build picker inside the expanded row without starting an engine.
vi.mock('@/containers/engines/EngineDetail', async () => {
  const { InstalledEngineBuilds } = await import('./InstalledEngineBuilds')
  return {
    EngineDetail: ({ providerName }: { providerName: EngineId }) => (
      <div data-testid="engine-settings" className="w-full">
        <InstalledEngineBuilds engine={providerName} />
      </div>
    ),
  }
})

vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    PlatformFeatures: new Proxy(actual.PlatformFeatures, {
      get: (target, key) =>
        key === 'mediaGeneration' ||
        key === 'voiceInput' ||
        key === 'turboquantEngine'
          ? true
          : target[key as keyof typeof target],
    }),
  }
})

const engine = (provider: string, active: boolean, models: number) =>
  ({
    provider,
    active,
    persist: true,
    settings: [],
    models: Array.from({ length: models }, (_, i) => ({ id: `m${i}` })),
  }) as unknown as ModelProvider

// Worst-case copy: a managed engine's build is its descriptor id.
const LONG_BUILD = 'vllm-0.11.2-cu128-py312-ubuntu24.04-x86_64-2026.10.14'

const versions = (
  id: string,
  active: string,
  update: boolean
): EngineVersions =>
  ({
    engine: id,
    builds: [],
    active: { version: active, variant: 'macos-arm64' },
    latest: null,
    update: {
      needed: update,
      target: update ? { version: `${active}-next`, variant: 'x' } : null,
      apply: 'swap',
    },
  }) as unknown as EngineVersions

function seed() {
  useModelProvider.setState({
    providers: [
      engine('llamacpp-upstream', true, 128),
      engine('llamacpp', false, 3),
      engine('atomic-prism', true, 1),
      engine('foundry-local', true, 12),
      engine('vllm', true, 0),
      engine('tensorrt-llm', false, 0),
    ],
  })
  useEngineVersionsStore.setState({
    engines: {
      'llamacpp-upstream': {
        ...versions('llamacpp-upstream', 'b10840', true),
        active_choice: 'client',
        builds: [
          {
            version: 'b10840',
            variant: 'macos-arm64',
            origin: 'bundled',
            active: true,
            in_use: true,
            removable: false,
            not_removable_reason: 'active',
          },
          {
            version: 'b10839',
            variant: 'macos-arm64',
            origin: 'downloaded',
            active: false,
            in_use: false,
            removable: true,
          },
        ],
      },
      // Builds on disk, none of them active: the longest status a row says.
      'llamacpp': {
        ...versions('llamacpp', 'b9999-9.9.9', false),
        builds: [{ version: 'b9999-9.9.9', variant: 'macos-arm64' }],
        active: null,
      } as unknown as EngineVersions,
      'atomic-prism': versions('atomic-prism', 'prism-b10777', true),
      'vllm': versions('vllm', LONG_BUILD, true),
      'sd-cpp': versions('sd-cpp', 'master-883-137f740-a36f1b1a', true),
    },
  })
  useImageGenerationStore.setState({ status: null })
}

async function renderPage(width: number, fontSize: string, language: string) {
  await page.viewport(width, 800)
  setFontSize(fontSize)
  i18n.changeLanguage(language)
  seed()
  // The page column beside the 60 px rail and the 256 px sidebar.
  const { container } = render(
    <div className="app-shell flex w-full [--window-titlebar-height:42px]">
      <aside className="w-[316px] shrink-0">Sidebar</aside>
      <main data-testid="column" className="min-w-0 flex-1">
        {withTranslations(<InferenceEnginesOverview />)}
      </main>
    </div>
  )
  await settle(container)
  return screen.getByTestId('column')
}

const rows = (column: HTMLElement) =>
  Array.from(column.querySelectorAll<HTMLElement>('li[data-testid]'))

describe.each(['en', 'ru'])(
  'the inference engines overview in %s',
  (language) => {
    it.each(
      [1024, 1280].flatMap((width) =>
        [DEFAULT_FONT_SIZE, '16px', XL_FONT_SIZE].map((fontSize) => ({
          width,
          fontSize,
        }))
      )
    )(
      'keeps every row on one line inside its card at $width px / $fontSize',
      async ({ width, fontSize }) => {
        const column = await renderPage(width, fontSize, language)

        expectNoHorizontalOverflow(column)
        // The title truncates by design; at these widths it never has to.
        const title = column.querySelector('h1')!
        expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
        for (const heading of column.querySelectorAll<HTMLElement>(
          'h2 > span'
        )) {
          expectOneLine(heading)
        }

        // "Check for updates" stays beside the title.
        const check = within(column).getByRole('button', {
          name: i18n.t('providers:overview.checkForUpdates'),
        })
        expectOneLine(check.querySelector('span')!)
        expect(check.getBoundingClientRect().height).toBeCloseTo(32, 0)
        expect(check.getBoundingClientRect().top).toBeLessThan(
          title.getBoundingClientRect().bottom
        )

        const unavailable = await within(column).findByRole('region', {
          name: i18n.t('providers:overview.unavailable'),
        })
        const toggle = within(unavailable).getByRole('button', {
          name: i18n.t('providers:overview.unavailable'),
        })
        expectOneLine(toggle.querySelector('span')!)
        expectFits(toggle.querySelector('svg:last-child')!, toggle)
        expect(within(unavailable).queryByRole('list')).toBeNull()
        toggle.scrollIntoView({ block: 'end' })
        fireEvent.click(toggle)
        // The entire list must have its final height on the click frame.
        // Otherwise the first cards open offscreen while the panel grows.
        const list = within(unavailable).getByRole('list')
        expectFits(list, unavailable)
        await settle(column)
        expectNoHorizontalOverflow(unavailable)
        expectFits(toggle, column)
        const cards = within(unavailable).getAllByRole('listitem')
        await waitFor(() => expectFits(cards[0], column))
        const reference = rows(column)[0].getBoundingClientRect()
        let previousBottom = toggle.getBoundingClientRect().bottom
        for (const item of cards) {
          expectFits(item, unavailable)
          const bounds = item.getBoundingClientRect()
          expect(bounds.width).toBeCloseTo(reference.width, 0)
          expect(bounds.left).toBeCloseTo(reference.left, 0)
          expect(bounds.top).toBeGreaterThan(previousBottom)
          previousBottom = bounds.bottom
          const status = within(item).getByRole('status')
          expectFits(status, item)
          expectOneLine(status)
          const name = item.querySelector<HTMLElement>(':scope > span')!
          expectOneLine(name)
          expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth)
        }

        const all = rows(column)
        expect(all).toHaveLength(8)
        for (const row of all) {
          const status = row.querySelector<HTMLElement>('[data-status]')
          if (status) {
            expectOneLine(status)
            expectFits(status, row)
          }
          const update = within(row).queryByRole('button', {
            name: /^(Update|Обновить) /,
          })
          if (update) {
            expectOneLine(update.querySelector('span')!)
            expectFits(update, row)
          }
          expectFits(
            row.querySelector('button[aria-expanded][aria-label] svg')!,
            row
          )
        }

        // The header of every card stays one row: name, status, Update and
        // the chevron never wrap under each other.
        expectSameHeight(all)
      }
    )
  }
)

describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
  it.each([
    ['engine-row-llamacpp-upstream', 'engine-settings'],
    ['engine-row-sd-cpp', 'media-settings-panel'],
  ])(
    'unfolds %s settings under its header, inside the card, without widening it',
    async (rowId, panelId) => {
      setTheme(theme)
      const column = await renderPage(1024, XL_FONT_SIZE, 'en')
      const row = screen.getByTestId(rowId)
      const before = row.getBoundingClientRect().width

      within(row)
        .getByRole('button', { name: /^Show .* settings$/ })
        .click()
      await settle(column)

      const panel = screen.getByTestId(panelId)
      expectFits(panel, row)
      if (panelId === 'engine-settings') {
        const builds = within(panel).getByRole('list')
        expectFits(builds, panel)
        const [active, other] = within(builds).getAllByRole('listitem')
        expect(getComputedStyle(active).backgroundColor).not.toBe(
          getComputedStyle(other).backgroundColor
        )
        expectFits(within(active).getByText('active'), active)
        expectFits(
          within(other).getByRole('button', { name: 'Make active' }),
          other
        )
        for (const build of [active, other]) {
          expectFits(
            within(build).getByRole('button', { name: 'Remove' }),
            build
          )
        }
      }
      const header = row.firstElementChild!.getBoundingClientRect()
      expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        header.bottom
      )
      expect(row.getBoundingClientRect().width).toBeCloseTo(before, 0)
      expectNoHorizontalOverflow(column)
    }
  )
})
