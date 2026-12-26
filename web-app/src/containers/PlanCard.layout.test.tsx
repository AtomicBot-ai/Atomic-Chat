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
import { TaskCard } from './TaskDocument'
import { PlanReviewProvider } from './PlanReview'
import { PlanCard } from './PlanCard'

it.each([
  [1024, DEFAULT_FONT_SIZE, 'light'],
  [1280, XL_FONT_SIZE, 'dark'],
  [1440, XL_FONT_SIZE, 'light'],
] as const)(
  'keeps plan actions and long document names inside a narrow thread at %s px',
  async (width, fontSize, theme) => {
    await page.viewport(width, 800)
    setFontSize(fontSize)
    setTheme(theme)
    useWorkspacePreviewStore.getState().reset()
    const name = 'international-weekly-review-'.repeat(10) + '.md'
    const markdown =
      '# Shipping checklist\n\nVerify the Markdown export.\n\n' +
      'Long step. '.repeat(60)
    render(
      withTranslations(
        <div style={{ width: 310, marginLeft: 256 }}>
          <PlanReviewProvider
            threadId="task"
            activeId="plan:task:1"
            locked={false}
            hasInput={false}
            execute={() => {}}
          >
            <PlanCard id="plan:task:1" markdown={markdown} />
            <TaskCard
              name={name}
              source="attached"
              size={1025}
              open={() => {}}
            />
            <TaskCard name={name} source="created" open={() => {}} />
          </PlanReviewProvider>
        </div>
      )
    )
    await settle()
    const card = screen.getByRole('region', { name: 'Plan' })
    expectNoHorizontalOverflow(card)
    expect(card).toHaveTextContent('Shipping checklist')
    expect(card).toHaveTextContent('Verify the Markdown export.')
    expect(card).not.toHaveTextContent('Long step')
    for (const button of screen.getAllByRole('button')) {
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(566)
    }
    const summary = screen
      .getByText('Verify the Markdown export.')
      .getBoundingClientRect()
    const previewTarget = document
      .elementFromPoint(summary.left + 5, summary.top + 5)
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
    expect(screen.queryByRole('button', { name: 'Execute plan' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Return plan to chat' }))
    await settle()
    expect(screen.getByRole('button', { name: 'Execute plan' })).toBeVisible()
  }
)
