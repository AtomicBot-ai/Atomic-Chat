import { fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it } from 'vitest'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { PlanCard } from './PlanCard'

it.each([
  [1024, DEFAULT_FONT_SIZE, 'light'],
  [1280, XL_FONT_SIZE, 'dark'],
] as const)(
  'clips the inline plan and restores its height after closing at %s px',
  async (width, fontSize, theme) => {
    await page.viewport(width, 800)
    setFontSize(fontSize)
    setTheme(theme)
    useWorkspacePreviewStore.getState().reset()
    const markdown =
      (theme === 'light'
        ? '# Shipping checklist'
        : 'Review the shipping checklist.') +
      '\n\n' +
      Array.from(
        { length: 20 },
        (_, i) => `${i + 1}. Verify the Markdown export.`
      ).join('\n')
    render(
      withTranslations(
        <div style={{ width: 'min(28rem, 100%)' }}>
          <PlanCard id="plan:task:1" markdown={markdown} />
        </div>
      )
    )
    await settle()
    const card = screen.getByRole('region', { name: 'Plan' })
    const height = card.getBoundingClientRect().height
    expectNoHorizontalOverflow(card)
    const body = card.querySelector('.markdown')!
    expect(body.getBoundingClientRect().bottom).toBeGreaterThan(
      card.getBoundingClientRect().bottom
    )
    const lead = body.querySelector(theme === 'light' ? 'h1' : 'p')!
    const item = body.querySelector('li')!
    expect(parseFloat(getComputedStyle(lead).fontSize)).toBeGreaterThan(
      parseFloat(getComputedStyle(item).fontSize)
    )
    const bounds = card.getBoundingClientRect()
    const previewTarget = document
      .elementFromPoint(bounds.left + bounds.width / 2, bounds.bottom - 12)
      ?.closest('button')
    expect(previewTarget).toBe(
      screen.getByRole('button', { name: 'Open plan in side panel' })
    )
    for (const name of ['Copy', 'Download Markdown']) {
      const button = screen.getByRole('button', { name })
      const box = button.getBoundingClientRect()
      expect(
        document
          .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          ?.closest('button')
      ).toBe(button)
    }
    fireEvent.click(previewTarget!)
    expect(card.getBoundingClientRect().height).toBeLessThan(height / 2)
    fireEvent.click(screen.getByRole('button', { name: 'Return plan to chat' }))
    await settle()
    expect(card.getBoundingClientRect().height).toBeCloseTo(height)
  }
)
