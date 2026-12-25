import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { ToasterProvider } from '@/providers/ToasterProvider'
import { GitHubStarPrompt } from '@/components/GitHubStarPrompt'
import i18n from '@/i18n/setup'
import {
  expectFits,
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

afterEach(() => {
  toast.dismiss()
})

function ChatFixture({ streaming }: { streaming: boolean }) {
  const pending = useGitHubStarPrompt(streaming)
  return (
    <>
      <ToasterProvider />
      {pending && <GitHubStarPrompt />}
      <button>Copy URL</button>
      <button>Send test request</button>
    </>
  )
}

it.each([
  [1024, '20px', 'dark'],
  [360, '20px', 'light'],
  [1280, '16px', 'light'],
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
    const copy = screen.getByRole('button', { name: 'Copy URL' })
    const before = copy.getBoundingClientRect()
    rerender(withTranslations(<ChatFixture streaming={false} />))
    const action = await screen.findByRole('button', {
      name: i18n.t('chat:githubStar.action'),
    })
    await settle(container)
    const card = screen.getByRole('complementary')
    expect(card.closest('[data-sonner-toast]')).not.toBeNull()
    expect(card.querySelector('.github-star-gem')).toBeVisible()
    expect(card).toHaveTextContent(i18n.t('chat:githubStar.title'))
    expect(card).toHaveTextContent(i18n.t('chat:githubStar.description'))
    // The illustrated orbits extend past their clipped panel by design.
    const art = card.querySelector('.github-star-art')!
    expect(getComputedStyle(art).overflowX).toBe('hidden')
    expectFits(art, card)
    expectFits(action.parentElement!, card)
    expectNoHorizontalOverflow(action.parentElement!)
    const bounds = card.getBoundingClientRect()
    expect(bounds.width).toBeCloseTo(Math.min(356, width - 32), 0)
    expect(bounds.right).toBeLessThanOrEqual(width)
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(copy.getBoundingClientRect().top).toBe(before.top)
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
    await waitFor(() => expect(card.isConnected).toBe(false))
  }
)

it('keeps the reminder pending behind an approval until the conversation has space', async () => {
  localStorage.setItem('atomic-github-star-active-visits', 'pending')
  await page.viewport(1024, 800)
  const overlay = document.createElement('dialog')
  document.body.append(overlay)
  overlay.showModal()
  const { container } = render(
    withTranslations(
      <>
        <ToasterProvider />
        <GitHubStarPrompt />
      </>
    )
  )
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
