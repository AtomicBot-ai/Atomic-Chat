import { fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it } from 'vitest'
import { expectNoHorizontalOverflow, settle } from '@/test/layout'
import { initializeReview, Review } from './Review'

it.each([
  [1024, '20px', 'Dark'],
  [1280, '16px', 'Light'],
] as const)(
  'reviews the controls and icon catalog at %i / %s / %s',
  async (width, size, theme) => {
    await page.viewport(width, 800)
    const url = location.href
    const root = document.documentElement
    root.classList.add('ds-review')
    try {
      initializeReview()
      render(<Review />)
      fireEvent.click(screen.getByRole('button', { name: theme }))
      if (size === '20px') {
        fireEvent.keyDown(screen.getByLabelText('Type size, 16px'), {
          key: 'Enter',
        })
        fireEvent.click(await screen.findByText('Extra Large · 20px'))
      }
      await settle()
      expect(root.style.getPropertyValue('--font-size-base')).toBe(size)
      expect(root.classList.contains('dark')).toBe(theme === 'Dark')
      expectNoHorizontalOverflow(screen.getByRole('main'))
      expect(
        screen
          .getByText('Reasoning')
          .closest('section')!
          .querySelector('[role="slider"]')
      ).toBeVisible()
      const field = screen.getByLabelText('Find an icon')
      fireEvent.change(field, { target: { value: 'Calendar' } })
      fireEvent.click(screen.getByTitle('Calendar'))
      expect(screen.getByText(/import \{ Calendar \}/)).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
      expect(screen.getByLabelText('Find an icon')).toHaveValue('')
    } finally {
      root.classList.remove('ds-review')
      history.replaceState(history.state, '', url)
    }
  }
)
