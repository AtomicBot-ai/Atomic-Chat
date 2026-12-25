import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Globe, House, Mic, SquarePen } from '../lucide'
import { IconEdit, IconMicrophone, IconWorld } from '../tabler'

it('renders Iconoir geometry with the shared stroke and accessible labels', () => {
  const { container } = render(
    <>
      <SquarePen size={16} aria-label="New chat" strokeWidth={2} />
      <IconEdit stroke={1.5} />
    </>
  )
  expect(screen.getByLabelText('New chat')).toHaveAttribute('width', '16')
  expect(
    container.querySelector('[data-iconoir="page-edit"] path')
  ).toBeInTheDocument()
  for (const icon of container.querySelectorAll('svg')) {
    expect(icon).toHaveAttribute('stroke-width', '1.8')
    expect(icon).toHaveAttribute('fill', 'none')
  }
})

it('fills the same Iconoir house outline for the selected state', () => {
  const { container } = render(<House size={18} />)
  const outline = container.querySelector('[data-icon-outline] path')
  const solid = container.querySelector('[data-icon-solid]')

  expect(outline).toBeInTheDocument()
  expect(solid?.querySelector('path')?.getAttribute('d')).toBe(
    outline?.getAttribute('d')
  )
  expect(solid).toHaveAttribute('fill', 'currentColor')
  expect(solid).toHaveAttribute('fill-rule', 'evenodd')
})

it('keeps both globe aliases outlined in selected controls', () => {
  const { container } = render(
    <div data-icon-selected="true">
      <Globe />
      <IconWorld />
    </div>
  )
  const globes = container.querySelectorAll('[data-iconoir="globe"]')

  expect(globes).toHaveLength(2)
  for (const globe of globes) {
    expect(globe).toHaveAttribute('fill', 'none')
  }
  expect(container.querySelector('[data-icon-solid]')).toBeNull()
})

it.each([Mic, IconMicrophone])(
  'fills the microphone capsule without changing the contour',
  (Microphone) => {
    const { container } = render(<Microphone />)
    const outline = container.querySelector('[data-icon-outline]')!
    const solid = container.querySelector('[data-icon-solid]')!

    const contours = (variant: Element) =>
      Array.from(variant.querySelectorAll('path'), (path) => path.getAttribute('d'))

    expect(contours(solid)).toEqual(contours(outline))
    expect(outline).toHaveAttribute('fill', 'none')
    expect(solid).toHaveAttribute('fill', 'currentColor')
    expect(solid.querySelector('path:last-child')).toHaveAttribute('fill', 'none')
  }
)
