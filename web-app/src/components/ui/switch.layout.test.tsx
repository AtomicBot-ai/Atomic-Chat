import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { userEvent } from '@vitest/browser/context'
import { setTheme, settle } from '@/test/layout'
import { Switch } from './switch'

it.each(['light', 'dark'] as const)(
  'preserves desktop switch geometry and keyboard operation in %s mode',
  async (theme) => {
    setTheme(theme)
    const { container, getByRole } = render(<Switch aria-label="Reasoning" />)
    await settle(container)
    const control = getByRole('switch')
    const thumb = control.querySelector('[data-slot="switch-thumb"]')!
    const start = thumb.getBoundingClientRect()
    expect(control.getBoundingClientRect()).toMatchObject({
      width: 38,
      height: 20,
    })
    expect(start).toMatchObject({ width: 20, height: 16 })
    control.focus()
    await userEvent.keyboard(' ')
    expect(control).toBeChecked()
    await Promise.all(thumb.getAnimations().map((a) => a.finished))
    expect(thumb.getBoundingClientRect().x - start.x).toBeCloseTo(14, 1)
  },
)
