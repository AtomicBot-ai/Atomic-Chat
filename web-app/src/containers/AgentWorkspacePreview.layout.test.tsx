import { act, render, screen, within } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/setup'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import { AgentWorkspacePreview } from './AgentWorkspacePreview'

vi.mock('@/services/agent/tauri', () => ({
  readAgentWorkspaceText: async ({
    relativePath,
  }: {
    relativePath: string
  }) => ({
    path: relativePath,
    content: '# ' + relativePath,
    truncated: false,
  }),
  statAgentWorkspaceFile: vi.fn(),
}))

afterEach(async () => {
  useWorkspacePreviewStore.getState().reset()
  await i18n.changeLanguage('en')
})

it.each([
  [260, 'ru', XL_FONT_SIZE, 'dark'],
  [540, 'en', DEFAULT_FONT_SIZE, 'light'],
] as const)(
  'keeps the active tab and Markdown controls visible at %i px',
  async (width, locale, fontSize, theme) => {
    await page.viewport(1024, 720)
    await i18n.changeLanguage(locale)
    setTheme(theme)
    setFontSize(fontSize)
    seedServiceHub()
    const store = useWorkspacePreviewStore.getState()
    const names = [
      'First file.md',
      'Second file.md',
      'Long filename with spaces and 100% coverage.md',
      'Last.md',
    ]
    for (const relativePath of names) {
      store.openFile({ rootId: 'docs', rootPath: '/workspace', relativePath })
    }
    const { container } = render(
      withTranslations(
        <div style={{ width, height: 480 }}>
          <AgentWorkspacePreview modal onClose={store.reset} />
        </div>
      )
    )
    const list = screen.getByRole('tablist')
    const checkActive = async (name: string) => {
      await screen.findByRole('heading', { name })
      await act(settle)
      const tab = screen.getByRole('tab', { name, selected: true })
      const bounds = list.getBoundingClientRect()
      const item = tab.parentElement!.getBoundingClientRect()
      expect(item.left).toBeGreaterThanOrEqual(bounds.left - 1)
      expect(item.right).toBeLessThanOrEqual(bounds.right + 1)
      const panel = screen.getByRole('tabpanel', { name })
      const buttons = within(panel).getAllByRole('button')
      expect(buttons.length).toBeGreaterThanOrEqual(3)
      const toolbar = buttons[0].parentElement!
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth + 1)
      return tab
    }
    const last = await checkActive(names[3])
    if (width === 540) {
      // Dragging the divider should keep the selected tab in view.
      container.firstElementChild!.setAttribute(
        'style',
        'width:260px;height:480px'
      )
      await act(settle)
      await checkActive(names[3])
    }
    await userEvent.click(last)
    await userEvent.keyboard('{ArrowLeft}')
    await checkActive(names[2])
    await userEvent.keyboard('{Delete}')
    expect(await checkActive(names[3])).toHaveFocus()
    expect(screen.getAllByRole('tab')).toHaveLength(3)
    await userEvent.keyboard('{Home}')
    await checkActive(names[0])
    await userEvent.click(
      screen.getByRole('button', { name: i18n.t('chat:tabs.closePane') })
    )
    expect(useWorkspacePreviewStore.getState().tabs).toHaveLength(0)
  }
)
