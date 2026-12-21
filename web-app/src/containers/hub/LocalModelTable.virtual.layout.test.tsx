import { act, render, screen, waitFor, within } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LocalModelTable, type LocalModelTableItem } from './LocalModelTable'
import {
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'
import type { HubEngineId } from '@/lib/hub-model-engines'
import type { CatalogModel } from '@/services/models/types'

vi.mock('@/containers/hub/ModelDetailPanel', () => ({
  ModelDetailPanel: ({
    model,
    onCollapse,
  }: {
    model: CatalogModel
    onCollapse: () => void
  }) => (
    <section data-testid="expanded-model" style={{ height: 288 }}>
      {model.model_name}
      <button onClick={onCollapse}>Collapse model</button>
    </section>
  ),
}))
const items: LocalModelTableItem[] = Array.from(
  { length: 100 },
  (_, index) => ({
    model: {
      model_name: `org/Model-${String(index).padStart(3, '0')}-4B-GGUF`,
      developer: 'org',
      downloads: index,
      num_quants: 1,
      num_safetensors: 0,
      quants: [
        { model_id: `model-${index}`, path: 'q4.gguf', file_size: '2 GB' },
      ],
    } as CatalogModel,
    section: index < 50 ? 'Recommended' : 'More models',
  })
)
const engines = new Set<HubEngineId>(['llamacpp'])
const visible = vi.fn()
const end = vi.fn()
function Fixture({
  offset = 0,
  width = 1000,
  linked,
}: {
  offset?: number
  width?: number
  linked?: string
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const [selected, select] = useState<string | null>(linked ?? null)
  const [filtered, filter] = useState(false)
  return withTranslations(
    <>
      <button onClick={() => filter(true)}>Show only last</button>
      <div
        ref={scroll}
        data-testid="catalog-scroll"
        style={{ height: 420, width, overflowY: 'auto' }}
      >
        <LocalModelTable
          items={filtered ? items.slice(-1) : items}
          selected={selected}
          revealSelected={!!linked}
          onSelect={select}
          budgetBytes={32 * 1024 ** 3}
          availableEngines={engines}
          scrollElementRef={scroll}
          initialScrollOffset={offset}
          onVisibleRowsChange={visible}
          onEndVisibleChange={end}
        />
      </div>
    </>
  )
}
const mountedRows = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-model-row]'))

describe('virtual Hub catalog', () => {
  it('mounts only the viewport, reaches the last model, and reports the actual feed end', async () => {
    await page.viewport(1280, 800)
    setTheme('light')
    visible.mockClear()
    end.mockClear()
    render(<Fixture />)
    await settle()
    await waitFor(() => expect(mountedRows().length).toBeGreaterThan(4))
    expect(mountedRows().length).toBeLessThan(20)
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '103')
    expect(end.mock.calls.some(([value]) => value === true)).toBe(false)
    const scroll = screen.getByTestId('catalog-scroll')
    await act(async () => {
      scroll.scrollTop = scroll.scrollHeight
    })
    await waitFor(() =>
      expect(
        mountedRows().some(
          (row) => row.dataset.modelRow === items[99].model.model_name
        )
      ).toBe(true)
    )
    await waitFor(() => expect(end).toHaveBeenLastCalledWith(true))
    expect(mountedRows().length).toBeLessThan(20)
    expect(
      mountedRows().some(
        (row) => row.dataset.modelRow === items[0].model.model_name
      )
    ).toBe(false)
    await waitFor(() =>
      expect(
        visible.mock.calls.some(([ids]) =>
          ids.includes(items[99].model.model_name)
        )
      ).toBe(true)
    )
    await act(async () =>
      userEvent.click(screen.getByRole('button', { name: 'Show only last' }))
    )
    await waitFor(() => expect(mountedRows()).toHaveLength(1))
    expect(mountedRows()[0].dataset.modelRow).toBe(items[99].model.model_name)
    expect(scroll.scrollTop).toBe(0)
  })

  it('restores scroll and measures an expanded/collapsed row without a nested scroll area', async () => {
    await page.viewport(1280, 800)
    render(<Fixture offset={2400} />)
    await settle()
    const scroll = screen.getByTestId('catalog-scroll')
    expect(scroll.scrollTop).toBeGreaterThan(2200)
    const top = scroll.getBoundingClientRect().top
    const row = mountedRows().find(
      (row) => row.getBoundingClientRect().top >= top
    )!
    const id = row.dataset.modelRow!
    await act(async () =>
      userEvent.click(row.querySelector<HTMLElement>('.local-model-toggle')!)
    )
    const panel = await screen.findByTestId('expanded-model')
    expect(panel.textContent).toContain(id)
    await settle()
    expect(
      panel.closest('tr')!.getBoundingClientRect().height
    ).toBeGreaterThanOrEqual(288)
    expect(mountedRows().length).toBeLessThan(20)
    await act(async () =>
      userEvent.click(
        within(panel).getByRole('button', { name: 'Collapse model' })
      )
    )
    await waitFor(() =>
      expect(screen.queryByTestId('expanded-model')).toBeNull()
    )
    await settle()
    expect(scroll.scrollTop).toBeGreaterThan(1800)
  })

  it('reveals a linked card and keeps its controls mounted while browsing elsewhere', async () => {
    await page.viewport(1280, 800)
    render(<Fixture linked={items[70].model.model_name} />)
    const scroll = screen.getByTestId('catalog-scroll')
    const panel = await screen.findByTestId('expanded-model')
    await waitFor(() => {
      const viewport = scroll.getBoundingClientRect()
      const card = panel.getBoundingClientRect()
      expect(card.top).toBeGreaterThanOrEqual(viewport.top - 1)
      expect(card.top).toBeLessThan(viewport.bottom)
    })
    await act(async () => {
      scroll.scrollTop = 0
    })
    await waitFor(() =>
      expect(mountedRows()[0].dataset.modelRow).toBe(items[0].model.model_name)
    )
    expect(screen.queryByTestId('expanded-model')).toBe(panel)
    expect(mountedRows().length).toBeLessThan(20)
    await act(async () => {
      scroll.scrollTop = scroll.scrollHeight
    })
    await waitFor(() =>
      expect(mountedRows().at(-1)?.dataset.modelRow).toBe(
        items[99].model.model_name
      )
    )
    expect(screen.queryByTestId('expanded-model')).toBe(panel)
    expect(mountedRows().length).toBeLessThan(20)
  })

  it('sorts the full catalog rather than just the mounted window', async () => {
    await page.viewport(1280, 800)
    render(<Fixture />)
    await settle()
    const sort = screen.getByRole('button', { name: /sort by model/i })
    await act(async () => userEvent.click(sort))
    await act(async () => userEvent.click(sort))
    await waitFor(() =>
      expect(mountedRows()[0]?.dataset.modelRow).toBe(
        items[99].model.model_name
      )
    )
    expect(mountedRows().length).toBeLessThan(20)
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '101')
  })
  it.each([580, 360])(
    'keeps variable-height rows aligned with enlarged text at %ipx',
    async (width) => {
      await page.viewport(900, 760)
      setFontSize(XL_FONT_SIZE)
      render(<Fixture width={width} />)
      await settle()
      const scroll = screen.getByTestId('catalog-scroll')
      await act(async () => {
        scroll.scrollTop = scroll.scrollHeight
      })
      await waitFor(() =>
        expect(
          mountedRows().some(
            (row) => row.dataset.modelRow === items[99].model.model_name
          )
        ).toBe(true)
      )
      await settle()
      const boxes = mountedRows().map((row) => row.getBoundingClientRect())
      for (let index = 1; index < boxes.length; index++) {
        expect(boxes[index].top).toBeGreaterThanOrEqual(
          boxes[index - 1].bottom - 1
        )
      }
      expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth)
      expect(mountedRows().length).toBeLessThan(20)
    }
  )
})
