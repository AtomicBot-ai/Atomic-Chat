import { render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import {
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  expectNoHorizontalOverflow,
} from '@/test/layout'
import { PiInteractionDialog } from './PiInteractionDialog'

it.each([
  [1024, '16px', 'light'],
  [1280, '20px', 'dark'],
] as const)(
  'centers a tool approval independently of the composer at %s px',
  async (width, size, theme) => {
    await page.viewport(width, 800)
    setFontSize(size)
    setTheme(theme)
    const title = JSON.stringify({
      type: 'atomic-approval',
      tool: 'write',
      input: { path: 'a'.repeat(600), content: 'line\n'.repeat(150) },
    })
    render(
      withTranslations(
        <div style={{ width: 300, height: 100 }}>
          <PiInteractionDialog
            threadId="task"
            request={{ id: 'req', method: 'select', title }}
          />
        </div>
      )
    )
    const dialog = screen.getByRole('dialog')
    await settle(dialog)
    await vi.waitFor(() => {
      const box = dialog.getBoundingClientRect()
      expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1)
      expect(Math.abs(box.y + box.height / 2 - 400)).toBeLessThan(1)
    })
    expectNoHorizontalOverflow(dialog)
    expect(
      screen
        .getByRole('button', { name: 'Approve once' })
        .getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(800)
  }
)
