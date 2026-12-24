import { act, render, screen, waitFor } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { afterEach, expect, it } from 'vitest'
import i18n from '@/i18n/setup'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { seedServiceHub } from '@/test/service-hub'
import { AgentWorkspaceLayout } from './AgentWorkspaceLayout'
import { ChatResultsPanel } from './ChatResultsPanel'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

it.each([
  [1280, 320, 'en', DEFAULT_FONT_SIZE, 'light'],
  [1024, 240, 'ru', XL_FONT_SIZE, 'dark'],
  [1280, 200, 'en', XL_FONT_SIZE, 'light'],
] as const)(
  'keeps long results and actions inside a %i px window at panel width %i',
  async (width, panelWidth, locale, fontSize, theme) => {
    await page.viewport(width, 720)
    await i18n.changeLanguage(locale)
    setTheme(theme)
    setFontSize(fontSize)
    seedServiceHub()
    const name = 'very-long-file-name'.repeat(7)
    const code = 'const value = "' + 'x'.repeat(500) + '"'
    render(
      withTranslations(
        <div style={{ width: panelWidth, height: 600 }}>
          <ChatResultsPanel
            onClose={() => {}}
            resources={{
              results: [{ kind: 'code', name: name + '.ts', id: 'code', code }],
              inputs: [
                {
                  kind: 'file',
                  name: name + '.txt',
                  id: 'file',
                  inlineContent: 'Attachment contents',
                },
              ],
            }}
          />
        </div>
      )
    )
    const panel = screen.getByRole('complementary')
    await act(settle)
    expectNoHorizontalOverflow(panel)
    expect(
      screen.getByRole('button', { name: i18n.t('chat:results.download') })
    ).toBeVisible()
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: /\.txt/ }))
    })
    await screen.findByText('Attachment contents')
    await act(settle)
    expectNoHorizontalOverflow(panel)
  }
)

it.each([
  [1024, false],
  [1280, false],
  [1280, true],
  [1440, true],
] as const)(
  'opens results at %i px and restores the conversation (with preview: %s)',
  async (width, withPreview) => {
    await page.viewport(width, 720)
    seedServiceHub()
    render(
      withTranslations(
        <div style={{ display: 'flex', height: '100vh' }}>
          <div style={{ width: width >= 1280 ? 300 : 60, flexShrink: 0 }} />
          <AgentWorkspaceLayout
            threadId={`chat-${width}-${withPreview}`}
            piAgent={withPreview}
            onAddExternal={() => {}}
            workspace={{ externalRoots: [] }}
            refreshKey={0}
            resources={{
              inputs: [],
              results: [
                { id: 'one', name: 'demo.py', kind: 'code', code: 'print(42)' },
              ],
            }}
          >
            <div className="flex-1" data-testid="conversation" />
          </AgentWorkspaceLayout>
        </div>
      )
    )
    await act(settle)
    const chat = screen.getByTestId('conversation')
    const workspaceWidth = chat.clientWidth
    if (withPreview) {
      act(() => {
        useWorkspacePreviewStore.getState().openPlan({
          id: 'plan',
          kind: 'plan',
          name: 'Implementation plan',
          markdown: '# Steps',
        })
      })
      await act(settle)
    }
    const before = chat.clientWidth
    const open = screen.getByRole('button', { name: 'Open results' })
    await act(async () => {
      await userEvent.click(open)
    })
    const panel = await screen.findByRole('complementary', { name: 'Results' })
    await act(settle)
    expectNoHorizontalOverflow(panel)
    if (width >= 1280) {
      expect(panel.clientWidth).toBeCloseTo(workspaceWidth * 0.32, 0)
      if (withPreview && width === 1280) {
        // A 980 px workspace shares the right column between preview and results.
        expect(screen.queryByRole('tab', { name: 'Implementation plan' })).toBeNull()
        expect(chat.clientWidth + panel.clientWidth).toBeCloseTo(workspaceWidth, 0)
      } else if (withPreview) {
        expect(
          screen.getByRole('tab', { name: 'Implementation plan' })
        ).toBeVisible()
        expect(chat.clientWidth).toBeLessThan(before)
      } else {
        expect(chat.clientWidth + panel.clientWidth).toBeCloseTo(before, 0)
      }
    } else {
      expect(screen.getByRole('dialog')).toContainElement(panel)
      expect(chat.clientWidth).toBe(before)
    }
    await act(async () => {
      await userEvent.keyboard('{Escape}')
    })
    await act(settle)
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    expect(screen.getByRole('button', { name: 'Open results' })).toHaveFocus()
    expect(chat.clientWidth).toBe(before)
    if (withPreview) {
      expect(screen.getByRole('tab', { name: 'Implementation plan' })).toBeVisible()
    }
  }
)
