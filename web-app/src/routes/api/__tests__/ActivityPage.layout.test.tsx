import { act, fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useApiServerLog } from '@/hooks/useApiServerLog'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectFits,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import type { ApiRequestEntry } from '@/types/apiServerLog'

import { ApiActivityPage } from '../activity'

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (config: unknown) => config,
}))

vi.mock('@/hooks/useLocalApiServerControl', () => ({
  useLocalApiServerControl: () => ({
    status: 'running',
    isRunning: true,
    isBusy: false,
    refreshStatus: vi.fn(),
  }),
}))

// The real feed listens to Tauri events; the log store is seeded instead.
vi.mock('@/hooks/useApiServerLogFeed', () => ({
  useApiServerLogFeed: () => ({ clear: vi.fn(), hydrate: vi.fn() }),
}))
vi.mock('@/hooks/useApiServerModelNotices', () => ({
  useApiServerModelNotices: () => {},
}))
vi.mock('@/containers/server/useServedContextLength', () => ({
  useServedContextLength: () => 131072,
}))

// A worst-case id and the previews a watched chat request carries.
const LONG_MODEL = 'unsloth/' + 'VeryLongModelName'.repeat(6) + '-Q4_K_M'

function request(id: string, endpoint: string): ApiRequestEntry {
  return {
    kind: 'request',
    id,
    seq: 0,
    startedAt: Date.now(),
    status: 'completed',
    method: 'POST',
    endpoint,
    model: LONG_MODEL,
    stream: true,
    durationMs: 12_480,
    ttftMs: 640,
    promptTokens: 12_345,
    completionTokens: 1_024,
    totalTokens: 13_369,
    promptPreview: 'Summarize the attached release notes in three bullets.',
    replyPreview: 'The release adds remote media providers and fixes.',
  }
}

/** The page column beside the 60 px rail and the 256 px sidebar. */
function Shell() {
  return withTranslations(
    <div className="flex w-full">
      <aside className="w-[316px] shrink-0">Sidebar</aside>
      <main className="min-w-0 flex-1">
        <ApiActivityPage />
      </main>
    </div>
  )
}

/** The search field, the list it heads, and the region holding both panes. */
function panes(container: HTMLElement) {
  const search = container.querySelector('input') as HTMLInputElement
  const list = search.closest('.management-panel') as HTMLElement
  const region = list.closest('[data-layout]') as HTMLElement
  return { search, list, region }
}

/** The placeholder's set width, measured with the field's own font. */
function placeholderWidth(input: HTMLInputElement): number {
  const style = getComputedStyle(input)
  const context = document.createElement('canvas').getContext('2d')!
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return context.measureText(input.placeholder).width
}

function expectPlaceholderLegible(input: HTMLInputElement) {
  const style = getComputedStyle(input)
  const room =
    input.clientWidth -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight)
  const needs = placeholderWidth(input)
  expect(
    needs,
    `"${input.placeholder}" needs ${needs.toFixed(1)} px; the field has ${room.toFixed(1)}`
  ).toBeLessThanOrEqual(room)
}

const box = (el: Element) => el.getBoundingClientRect()

beforeEach(() => {
  useApiServerLog.getState().reset()
  useApiServerLog.getState().hydrate([])
})

it('fades in the pane on opening and settles immediately when switching requests', async () => {
  await page.viewport(1280, 740)
  const { container } = render(<Shell />)
  act(() => {
    useApiServerLog.getState().applyBatch([
      { t: 'start', entry: request('b', 'embeddings') },
      { t: 'start', entry: request('a', 'chat/completions') },
    ])
  })
  await act(() => settle(container))
  const { region } = panes(container)

  fireEvent.click(screen.getByText('/chat/completions'))
  const details = region.children[1] as HTMLElement
  const [entrance] = details.getAnimations()
  expect(entrance?.effect?.getTiming().duration).toBe(140)
  entrance.pause()
  entrance.currentTime = 35
  expect(Number(getComputedStyle(details).opacity)).toBeLessThan(1)

  fireEvent.click(screen.getByText('/embeddings'))
  expect(region.children[1]).toBe(details)
  expect(details).toHaveTextContent('/embeddings')
  expect(getComputedStyle(details).opacity).toBe('1')
  expect(details.getAnimations()).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: 'Close request details' }))
  expect(region.children).toHaveLength(1)
  fireEvent.click(screen.getByText('/chat/completions'))
  expect(
    region.children[1].getAnimations()[0]?.effect?.getTiming().duration
  ).toBe(140)
})

describe.each(['light', 'dark'] as const)(
  'Server → Activity, %s theme',
  (theme) => {
    // Measure the actual page column with the sidebar open.
    const cases = [1024, 1280, 1440].flatMap((width) =>
      [DEFAULT_FONT_SIZE, XL_FONT_SIZE].map((fontSize) => ({ width, fontSize }))
    )

    it.each(cases)(
      'keeps the search legible and holds no empty details column at $width px / $fontSize',
      async ({ width, fontSize }) => {
        await page.viewport(width, 740)
        setTheme(theme)
        setFontSize(fontSize)
        const { container } = render(<Shell />)
        // The page measures itself through a ResizeObserver; let it answer
        // inside act.
        await act(() => settle(container))

        const { search, list, region } = panes(container)
        expectPlaceholderLegible(search)
        expectNoHorizontalOverflow(region)

        expect(box(list).width).toBeCloseTo(box(region).width, 0)
        expect(region.children).toHaveLength(1)
      }
    )

    it.each(cases)(
      'shows a selected request under or beside the list at $width px / $fontSize',
      async ({ width, fontSize }) => {
        await page.viewport(width, 740)
        setTheme(theme)
        setFontSize(fontSize)
        const { container } = render(<Shell />)
        act(() => {
          useApiServerLog.getState().applyBatch([
            { t: 'start', entry: request('b', 'embeddings') },
            { t: 'start', entry: request('a', 'chat/completions') },
          ])
        })
        // The page measures itself through a ResizeObserver; let it answer
        // inside act.
        await act(() => settle(container))

        const { search, list, region } = panes(container)
        expectPlaceholderLegible(search)
        expectNoHorizontalOverflow(region)
        expect(region.children).toHaveLength(1)
        const chart = screen.getByRole('img', {
          name: /Requests per 15 seconds/,
        })
        expectFits(chart, region.parentElement!)
        expectNoHorizontalOverflow(chart)
        expect(box(chart.lastElementChild!).height).toBeCloseTo(
          box(chart).height,
          0
        )
        expect(box(chart.firstElementChild!).height).toBe(0)
        fireEvent.click(screen.getByText('/chat/completions'))
        const details = region.children[1] as HTMLElement
        expect(details.textContent).toContain('/chat/completions')
        expectFits(details, region)
        expect(box(details).height).toBeCloseTo(box(list).height, 0)

        const layout = region.dataset.layout
        const textSize = parseFloat(getComputedStyle(region).fontSize)
        const roomForDetails = region.getBoundingClientRect().width - 392 - 34
        expect(layout).toBe(
          roomForDetails < 30 * textSize ? 'stacked' : 'split'
        )
        if (layout === 'stacked') {
          expect(box(details).top).toBeGreaterThan(box(list).bottom)
          expect(box(list).width).toBeCloseTo(box(region).width, 0)
          expect(box(details).width).toBeCloseTo(box(region).width, 0)
        } else {
          expect(box(details).top).toBeCloseTo(box(list).top, 0)
          expect(box(details).left).toBeGreaterThan(box(list).right)
        }
      }
    )
  }
)
