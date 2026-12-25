import { fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
} from '@/test/layout'
import GlobalError from './GlobalError'

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'keeps recovery visible with long diagnostics at %ipx, %s in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setTheme(theme)
    setFontSize(font)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(<GlobalError error={'UnhandledException'.repeat(500)} />)
      const main = screen.getByRole('main')
      fireEvent.click(screen.getByText('Details'))
      await settle(main)
      expectNoHorizontalOverflow(main)
      const diagnostics = main.querySelector('pre')!
      expect(diagnostics.scrollHeight).toBeGreaterThan(diagnostics.clientHeight)
      expect(diagnostics.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        800
      )
      expect(screen.getByRole('button', { name: 'Reload page' })).toBeVisible()
    } finally {
      log.mockRestore()
      document.body.classList.remove('loaded')
    }
  }
)
