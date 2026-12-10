import { render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it } from 'vitest'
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

function ChatFixture({ streaming }: { streaming: boolean }) {
  useGitHubStarPrompt(streaming)
  return <ToasterProvider />
}

it.each([
  [1024, '20px', 'dark'],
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
    expectNoHorizontalOverflow(container)
    expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(
      action.getBoundingClientRect().left
    )
    expect(action.getBoundingClientRect().right).toBeLessThanOrEqual(
      toast.getBoundingClientRect().right
    )
  }
)
