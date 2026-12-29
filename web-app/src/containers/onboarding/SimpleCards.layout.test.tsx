import { fireEvent, render } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { it, expect } from 'vitest'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { DeviceModels } from './DeviceModels'
import { SimpleCards } from './SimpleCards'
import type { DownloadOption } from './useModelOptions'
import './onboarding.css'

const items = [
  'LFM3-1.7B',
  'LFM3-1.7B-Uncensored',
  'Qwen-Local-GGUF-Long-Context-Instruction-Tuned-Q4_K_M',
  'Mistral',
  'Qwen-Local-GGUF-Long-Context-Instruction-Tuned-Q4_K_M-Uncensored',
  'Mistral-Uncensored',
].map(
  (name) =>
    ({
      key: name,
      title: name,
      detail: 'Reasoning and multi-step tasks for a long conversation',
      sizeLabel: '12.45 GB',
      catalog: { model_name: 'AtomicChat/' + name + '-GGUF' },
    }) as DownloadOption
)

const local = Array.from({ length: 24 }, (_, index) => ({
  kind: 'library' as const,
  key: 'local-' + index,
  title: 'Qwen4 35B A3B Uncensored AD Long Context Instruction Tuned ' + index,
  matchIds: ['model-Q4_K_M'],
  provider: 'llamacpp-upstream',
  modelId: 'id-' + index,
  iconSrc: null,
  detail: 'General-purpose chat and writing',
}))

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
  [544, '20px', 'light'],
  [480, '13px', 'dark'],
] as const)(
  'fits the recommendations and edition switch at %i with %s in %s',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const { container } = render(
      withTranslations(
        <div className="ob-shell">
          <main className="ob-setup">
            <header className="ob-setup-nav">
              <button className="ob-text">Skip setup</button>
            </header>
            <div
              className="ob-content ob-model-step ob-simple"
              data-visible="true"
            >
              <h1>Choose a model</h1>
              <p className="ob-lead">Recommended · 16 GB RAM · 80 GB free</p>
              <SimpleCards
                recommendations={items}
                selected={items[0]}
                local={[]}
                icon={() => null}
              />
              <DeviceModels
                models={local}
                picked={local[1]}
                icon={() => null}
              />
              <button className="ob-primary ob-start">
                Download · 12.45 GB
              </button>
              <button className="ob-text ob-advanced-link">
                More models from Hugging Face
              </button>
            </div>
          </main>
        </div>
      )
    )
    await settle(container)
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('.ob-card')
    )
    expect(cards).toHaveLength(3)
    expectNoHorizontalOverflow(container.querySelector('.ob-simple')!)
    for (const card of cards) expectNoHorizontalOverflow(card)
    const [primary, second, third] = cards.map((card) =>
      card.getBoundingClientRect()
    )
    expect(cards[0].querySelector('.ob-card-tick svg')).toBeTruthy()
    expect(cards[0].querySelector('.ob-card-purpose')?.textContent).toBe(
      'Lightweight'
    )
    if (width === 1280) expect(primary.width).toBeGreaterThan(360)
    if (width >= 1024) {
      expect(primary.height).toBeGreaterThanOrEqual(270)
      expect(primary.top).toBe(second.top)
      expect(primary.top).toBe(third.top)
      expect(second.right).toBeLessThan(primary.left)
      expect(primary.right).toBeLessThan(third.left)
    } else {
      expect(primary.bottom).toBeLessThan(second.top)
    }
    const switches = container.querySelectorAll<HTMLElement>('[role=switch]')
    expect(switches).toHaveLength(3)
    for (const toggle of switches) {
      toggle.scrollIntoView({ block: 'nearest' })
      const rect = toggle.getBoundingClientRect()
      expect(
        toggle.contains(document.elementFromPoint(rect.x + 4, rect.y + 6))
      ).toBe(true)
    }
    const toggleList =
      container.querySelector<HTMLButtonElement>('.ob-local-toggle')!
    const list = container.querySelector<HTMLElement>('.ob-local-list')!
    const action = container.querySelector<HTMLElement>('.ob-start')!
    expect(list.hidden).toBe(true)
    expectNoHorizontalOverflow(toggleList)
    if (width >= 1024)
      expect(action.getBoundingClientRect().bottom).toBeLessThan(800)
    fireEvent.click(toggleList)
    await settle(container)
    expect(list.hidden).toBe(false)
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    expect(list.clientHeight).toBeLessThanOrEqual(256)
    expectNoHorizontalOverflow(list)
    const item = list.querySelector<HTMLElement>('.ob-local-item')!
    expect(item.offsetHeight).toBeLessThan(84)
    expect(action.getBoundingClientRect().bottom).toBeLessThan(800)
    expect(toggleList.getBoundingClientRect().top).toBeGreaterThan(0)
    fireEvent.click(toggleList)
    expect(list.hidden).toBe(true)
  }
)

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
  [480, '20px', 'dark'],
] as const)(
  'keeps Strata, size and model name visible at %i',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const { container } = render(
      withTranslations(
        <div className="ob-shell">
          <main className="ob-setup">
            <div
              className="ob-content ob-model-step ob-simple"
              data-visible="true"
            >
              <SimpleCards
                recommendations={items.slice(0, 3)}
                selected={items[0]}
                local={[]}
                icon={() => null}
                strata={{
                  kind: 'hardware',
                  provider: 'strata',
                  title: 'Qwen3.8-Flash-Next IQ3_S',
                  bytes: 85731968736,
                  key: 'strata',
                  installed: false,
                  detail: 'Strata',
                  matchIds: ['iq3-s-dflash2'],
                  iconSrc: null,
                  entry: { provider: 'strata', descriptor: {} as never },
                }}
              />
            </div>
          </main>
        </div>
      )
    )
    await settle(container)
    const cards = container.querySelectorAll<HTMLElement>('.ob-card')
    expect(cards).toHaveLength(3)
    const card = cards[2]
    expectNoHorizontalOverflow(card)
    expect(card.querySelector('.ob-card-purpose')?.textContent).toBe('Coding')
    const badge = card.querySelector<HTMLElement>('.ob-strata-badge')!
    const size = badge.nextElementSibling!
    expect(size.textContent).toBe('79.8 GB')
    expect(badge.getBoundingClientRect().right).toBeLessThan(
      size.getBoundingClientRect().left
    )
    if (width >= 1024)
      expect(card.offsetLeft).toBeGreaterThan(cards[0].offsetLeft)
  }
)

it('keeps all three use cases and setup actions visible on a short desktop', async () => {
  await page.viewport(1024, 640)
  setFontSize('16px')
  setTheme('dark')
  const rows = ['Qwen4-35B-A3B', 'Muse-Glimmer-1.5-30B', 'LFM2.5-24B-A2B'].map(
    (name) => ({
      ...items[0],
      key: name,
      title: name.replaceAll('-', ' '),
      catalog: {
        ...items[0].catalog,
        model_name: 'AtomicChat/' + name + '-GGUF',
      },
    })
  )
  const { container } = render(
    withTranslations(
      <div className="ob-shell">
        <main className="ob-setup">
          <header className="ob-setup-nav">
            <button className="ob-text">Skip setup</button>
          </header>
          <div
            className="ob-content ob-model-step ob-simple"
            data-visible="true"
          >
            <h1>Choose a model</h1>
            <p className="ob-lead">
              Recommended for this device · 24 GB RAM · 105.1 GB free storage
            </p>
            <SimpleCards
              recommendations={rows}
              local={[]}
              selected={rows[0]}
              icon={() => null}
            />
            <DeviceModels models={local} icon={() => null} />
            <button className="ob-primary ob-start">Download · 12.45 GB</button>
            <button className="ob-text ob-advanced-link">More models from Hugging Face</button>
          </div>
        </main>
      </div>
    )
  )
  await settle(container)
  expect(container.querySelectorAll('.ob-card-purpose')).toHaveLength(3)
  for (const copy of container.querySelectorAll('.ob-card-description')) {
    expect(copy.scrollHeight).toBeLessThanOrEqual(copy.clientHeight + 1)
  }
  expect(
    container.querySelector('.ob-advanced-link')!.getBoundingClientRect().bottom
  ).toBeLessThanOrEqual(640)
})
