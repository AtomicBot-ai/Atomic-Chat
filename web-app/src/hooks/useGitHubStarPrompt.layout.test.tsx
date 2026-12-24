import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import { GitHubStarPrompt } from '@/components/GitHubStarPrompt'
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
  const pending = useGitHubStarPrompt(streaming)
  return (
    <>
      {pending && <GitHubStarPrompt />}
      <button>Copy URL</button>
      <button>Send test request</button>
    </>
  )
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
    sessionStorage.clear()
    localStorage.setItem('atomic-github-star-active-visits', '2')
    const { container, rerender } = render(
      withTranslations(<ChatFixture streaming={false} />)
    )
    rerender(withTranslations(<ChatFixture streaming />))
    expect(screen.queryByRole('complementary')).toBeNull()
    rerender(withTranslations(<ChatFixture streaming={false} />))
    const action = await screen.findByRole('button', {
      name: i18n.t('chat:githubStar.action'),
    })
    await settle(container)
    const row = screen.getByRole('complementary')
    expectNoHorizontalOverflow(row)
    for (const name of ['Copy URL', 'Send test request']) {
      const button = screen.getByRole('button', { name })
      expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        button.getBoundingClientRect().top
      )
    }
    const close = screen.getByRole('button', { name: i18n.t('common:close') })
    open.mockClear()
    if (width === 1280) {
      fireEvent.click(action)
      expect(open).toHaveBeenCalledWith(
        'https://github.com/AtomicBot-ai/Atomic-Chat'
      )
    } else {
      if (width === 1024) fireEvent.keyDown(window, { key: 'Escape' })
      else fireEvent.click(close)
      expect(open).not.toHaveBeenCalled()
    }
    await waitFor(() => expect(row.isConnected).toBe(false))
  }
)

it('keeps the reminder pending behind an approval until the conversation has space', async () => {
  localStorage.setItem('atomic-github-star-active-visits', 'pending')
  await page.viewport(1024, 800)
  const overlay = document.createElement('dialog')
  document.body.append(overlay)
  overlay.showModal()
  const { container } = render(withTranslations(<GitHubStarPrompt />))
  try {
    await settle(container)
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(localStorage.getItem('atomic-github-star-active-visits')).toBe(
      'pending'
    )
    overlay.close()
    overlay.remove()
    expect(await screen.findByRole('complementary')).toBeVisible()
    expect(localStorage.getItem('atomic-github-star-active-visits')).toBe('3')
  } finally {
    overlay.remove()
  }
})
