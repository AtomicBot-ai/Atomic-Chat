import { render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { AgentSkillSlashMenu } from './AgentSkillSlashMenu'

it.each([
  [1024, '20px', 'dark'],
  [1280, '16px', 'light'],
] as const)(
  'keeps the active skill visible in a short list at %ipx',
  async (width, font, theme) => {
    await page.viewport(width, 650)
    setTheme(theme)
    setFontSize(font)
    const skills = Array.from({ length: 40 }, (_, i) => ({
      name: 'long-custom-skill-with-a-description-' + i,
      description: 'Find a folder and review the files inside it.',
    }))
    const fixture = (index: number) =>
      withTranslations(
        <div className="relative w-96" style={{ top: 260 }}>
          <AgentSkillSlashMenu
            listId="skills"
            open
            skills={skills}
            activeIndex={index}
            loading={false}
            onSelect={vi.fn()}
            onActiveIndexChange={vi.fn()}
          />
          <textarea defaultValue="/" />
        </div>
      )
    const { rerender } = render(fixture(0))
    const input = screen.getByRole('textbox')
    input.focus()
    const menu = screen.getByRole('listbox')
    for (const index of [0, 39, 0]) {
      rerender(fixture(index))
      await settle(menu)
      const row = screen
        .getByRole('option', { selected: true })
        .getBoundingClientRect()
      const bounds = menu.getBoundingClientRect()
      expect(bounds.top).toBeGreaterThanOrEqual(51)
      expect(row.top).toBeGreaterThanOrEqual(bounds.top - 1)
      expect(row.bottom).toBeLessThanOrEqual(bounds.bottom + 1)
      expect(input).toHaveFocus()
      expectNoHorizontalOverflow(menu)
    }
  }
)
