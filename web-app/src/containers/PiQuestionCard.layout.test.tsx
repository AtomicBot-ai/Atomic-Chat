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
import { PiQuestionCard } from './PiQuestionCard'

it.each([
  [1024, DEFAULT_FONT_SIZE, 'light'],
  [1280, XL_FONT_SIZE, 'dark'],
] as const)(
  'fits grouped questions and editable answers in the transcript at %s px',
  async (width, size, theme) => {
    await page.viewport(width, 800)
    setFontSize(size)
    setTheme(theme)
    const questions = [
      'Which runtime?',
      'Which export formats?',
      'Where should this run?',
    ].map((question, i) => ({
      question,
      multiple: i === 1,
      options: [
        'Browser',
        'A long option with an unbroken identifier ' + 'x'.repeat(120),
      ],
    }))
    render(
      withTranslations(
        <div style={{ width: 'min(100%, 36rem)' }}>
          <PiQuestionCard questions={questions} submit={async () => {}} />
        </div>
      )
    )
    const form = screen.getByRole('form')
    await settle(form)
    expectNoHorizontalOverflow(form)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    const second = screen.getByRole('group', { name: 'Which export formats?' })
    const animation = getComputedStyle(second).animationName
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      expect(animation).not.toBe('none')
    await settle(form)
    expectNoHorizontalOverflow(form)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('group', { name: 'Which runtime?' })).toBeVisible()
  }
)
