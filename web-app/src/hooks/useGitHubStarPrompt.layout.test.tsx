import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import { ToasterProvider } from '@/providers/ToasterProvider'
import i18n from '@/i18n/setup'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { useGitHubStarPrompt } from './useGitHubStarPrompt'

const { open } = vi.hoisted(() => ({
  open: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({ opener: () => ({ open }) }),
}))

function ChatFixture({ streaming }: { streaming: boolean }) {
  useGitHubStarPrompt(streaming)
  return <ToasterProvider />
}

it.each([
  [1024, '20px', 'dark'],
  [360, '20px', 'light'],
  [1280, '13px', 'light'],
] as const)(
  'fits the star action at %ipx with %s text in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    i18n.changeLanguage('ru')
    localStorage.setItem('atomic-github-star-active-visits', '2')
    const { container, rerender } = render(
      withTranslations(<ChatFixture streaming={false} />)
    )
    rerender(withTranslations(<ChatFixture streaming />))
    const action = await screen.findByRole('button', {
      name: i18n.t('chat:githubStar.action'),
    })
    await settle(container)
    const toast = action.closest('[data-sonner-toast]')!
    const title = screen.getByText(i18n.t('chat:githubStar.title'))
    const bounds = toast.getBoundingClientRect()
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth)
    expectNoHorizontalOverflow(action.parentElement!)
    expect(title.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      action.getBoundingClientRect().top
    )
    expect(action.getBoundingClientRect().right).toBeLessThanOrEqual(
      bounds.right
    )
    const close = screen.getByRole('button', { name: i18n.t('common:close') })
    open.mockClear()
    if (width === 1280) {
      fireEvent.click(action)
      expect(open).toHaveBeenCalledWith(
        'https://github.com/AtomicBot-ai/Atomic-Chat'
      )
    } else {
      fireEvent.click(close)
      expect(open).not.toHaveBeenCalled()
    }
    await waitFor(() => expect(title.isConnected).toBe(false))
  }
)
