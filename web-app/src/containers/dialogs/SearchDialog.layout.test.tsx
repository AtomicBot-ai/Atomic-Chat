import { act, fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { describe, expect, it, vi } from 'vitest'
import { useThreads } from '@/hooks/useThreads'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectSameHeight,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { SearchDialog } from './SearchDialog'

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/lib/extension', () => ({ ExtensionManager: {} }))

describe('chat search layout', () => {
  it.each([
    [1280, 800, DEFAULT_FONT_SIZE, 'light'],
    [1024, 720, XL_FONT_SIZE, 'dark'],
    [360, 390, XL_FONT_SIZE, 'light'],
  ] as const)(
    'fits %i × %i at %s in %s mode',
    async (width, height, size, theme) => {
      await page.viewport(width, height)
      setFontSize(size)
      setTheme(theme)
      useThreads.getState().setThreads(
        Array.from({ length: 10 }, (_, index) => ({
          id: String(index),
          title: 'Release ' + index + ' — ' + 'LongChatTitle'.repeat(12),
          updated: index,
          metadata: { project: { name: 'LongProjectName'.repeat(10) } },
        })) as Thread[]
      )
      render(withTranslations(<SearchDialog open onOpenChange={vi.fn()} />))
      await act(async () => settle())
      const dialog = screen.getByRole('dialog', { name: 'Search chats' })
      const input = screen.getByRole('combobox')
      const list = screen.getByRole('listbox')
      const sheet = dialog.getBoundingClientRect()
      expect(sheet.width).toBe(Math.min(520, width - 32))
      expect(sheet.left).toBeCloseTo((width - sheet.width) / 2)
      expect(sheet.bottom).toBeLessThanOrEqual(height - 23)
      expect(list.getBoundingClientRect().top - sheet.top).toBeCloseTo(62)
      expectNoHorizontalOverflow(dialog)
      const rows = screen.getAllByRole('option').slice(1)
      expectSameHeight(rows)
      expect(rows[0].offsetHeight).toBe(54)
      for (const row of rows) {
        fireEvent.keyDown(input, { key: 'ArrowDown' })
      }
      expect(list.scrollTop).toBeGreaterThan(0)
      expect(rows[5].getBoundingClientRect().bottom).toBeLessThanOrEqual(
        list.getBoundingClientRect().bottom + 1
      )
      fireEvent.change(input, { target: { value: 'Release 3' } })
      await act(async () => settle())
      expect(screen.getAllByRole('option')).toHaveLength(1)
      expect(list.offsetHeight).toBe(62)
      expect(dialog.getBoundingClientRect().top).toBeCloseTo(sheet.top)
      expectNoHorizontalOverflow(dialog)
      fireEvent.change(input, { target: { value: 'zzz' } })
      await act(async () => settle())
      expect(screen.getByText('No results found')).toBeTruthy()
      expectNoHorizontalOverflow(dialog)
    }
  )
})
