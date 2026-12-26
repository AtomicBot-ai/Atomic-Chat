import { act, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'

import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectTextCentered,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { LeaveGenerationDialog } from './LeaveGenerationDialog'

vi.mock('@tanstack/react-router', () => ({
  useRouterState: () => 'images',
  useBlocker: () => ({ status: 'blocked', reset: vi.fn(), proceed: vi.fn() }),
}))
vi.mock('@/stores/image-generation-store', () => ({
  useImageGenerationStore: () => true,
}))
vi.mock('@/stores/video-generation-store', () => ({
  useVideoGenerationStore: () => false,
}))

it.each([
  [1024, XL_FONT_SIZE, 'dark'],
  [1280, DEFAULT_FONT_SIZE, 'light'],
] as const)(
  'fits the generation warning at %s px',
  async (width, size, theme) => {
    await page.viewport(width, 800)
    setFontSize(size)
    setTheme(theme)
    render(withTranslations(<LeaveGenerationDialog />))
    const dialog = screen.getByRole('dialog')
    await act(() => settle(dialog))
    expectNoHorizontalOverflow(dialog)
    const stay = screen.getByRole('button', { name: 'Stay' })
    const leave = screen.getByRole('button', { name: 'Leave' })
    expectTextCentered(stay)
    expectTextCentered(leave)
    expect(stay.getBoundingClientRect().right).toBeLessThan(
      leave.getBoundingClientRect().left
    )
  }
)
