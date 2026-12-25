import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useThreads } from '@/hooks/useThreads'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectSameHeight,
  expectSameWidth,
  expectVerticallyCentered,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import AgentHistoryCard from './AgentHistoryCard'

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))

afterEach(async () => {
  await page.viewport(1280, 800)
  vi.mocked(invoke).mockReset()
  useThreads.setState({ threads: {}, searchIndex: null })
})

it('stacks the sources in a narrow settings column with longer actions', async () => {
  setFontSize(XL_FONT_SIZE)
  const { container } = render(
    withTranslations(
      <div className="settings-surface settings-category-body" style={{ width: 320 }}>
        <AgentHistoryCard />
      </div>
    )
  )
  for (const action of screen.getAllByText('Choose chats')) {
    action.firstChild!.textContent = 'Choose conversations to import'
  }
  await settle()
  const cards = screen.getAllByRole('button')
  expect(cards).toHaveLength(4)
  for (let i = 1; i < cards.length; i++) {
    expect(cards[i].getBoundingClientRect().top).toBeGreaterThan(
      cards[i - 1].getBoundingClientRect().bottom
    )
  }
  expectSameWidth(cards)
  expectNoHorizontalOverflow(container.firstElementChild as HTMLElement)
})

it.each([
  [1024, XL_FONT_SIZE, 'dark', 'Codex', 'codex'],
  [1280, DEFAULT_FONT_SIZE, 'light', 'Claude Code', 'claude'],
  [1024, XL_FONT_SIZE, 'light', 'GitHub Copilot CLI', 'copilot'],
  [1280, DEFAULT_FONT_SIZE, 'dark', 'Pi', 'pi'],
] as const)(
  'imports only selected chats at %i px with %s text in %s from %s',
  async (width, font, theme, agent, source) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const title = 'Question ' + 'large-file-name'.repeat(12)
    const thread = {
      id: 'agent-one',
      title,
      updated: 1234,
      metadata: { kind: 'agent', importedFrom: source },
    }
    const workspace = {
      key: 'workspace',
      name: 'Repository',
      path: '/projects/' + 'very-long-path/'.repeat(15) + 'Repository',
    }
    vi.mocked(invoke)
      .mockResolvedValueOnce({
        chats: [
          {
            ...thread,
            workspace,
            imported: false,
          },
          {
            ...thread,
            workspace,
            id: 'agent-two',
            imported: true,
          },
          {
            ...thread,
            id: 'agent-three',
            title: 'Unrelated',
            imported: false,
          },
        ],
        failed: 0,
      })
      .mockResolvedValueOnce({ threads: [thread], failed: 0, skipped: 0 })
    const { container } = render(
      withTranslations(
        <div
          className="settings-detail settings-surface settings-category-body"
          style={{ marginLeft: 256, padding: 16, maxWidth: 712 }}
        >
          <AgentHistoryCard />
        </div>
      )
    )
    expect(invoke).not.toHaveBeenCalled()
    screen.getByRole('heading', { name: 'Choose a source', level: 3 })
    const cards = screen.getAllByRole('button')
    await settle()
    expect(cards).toHaveLength(4)
    expectSameWidth(cards)
    const actions = screen.getAllByText('Choose chats')
    for (const i of [0, 2]) {
      expectSameHeight(cards.slice(i, i + 2))
      const left = cards[i].getBoundingClientRect()
      const right = cards[i + 1].getBoundingClientRect()
      expect(left.top).toBe(right.top)
      expect(right.left - left.right).toBeGreaterThanOrEqual(12)
      expect(actions[i].getBoundingClientRect().top).toBe(
        actions[i + 1].getBoundingClientRect().top
      )
    }
    expect(cards[2].getBoundingClientRect().top).toBeGreaterThan(
      cards[0].getBoundingClientRect().bottom
    )
    for (const name of ['Codex', 'Claude Code', 'Pi', 'GitHub Copilot CLI']) {
      const card = screen.getByRole('button', {
        name: `Choose chats from ${name}`,
      })
      const logo = card.querySelector('div img, div svg')!
      expect(logo.getBoundingClientRect().width).toBeGreaterThan(0)
      expectVerticallyCentered(logo, screen.getByText(name))
      expectNoHorizontalOverflow(card)
    }
    expectNoHorizontalOverflow(container)
    fireEvent.click(
      screen.getByRole('button', { name: `Choose chats from ${agent}` })
    )
    await screen.findByText('Already imported')
    expect(invoke).toHaveBeenCalledWith('list_agent_chats', { source })
    await act(async () => {
      await settle()
    })
    expectNoHorizontalOverflow(screen.getByRole('dialog'))
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      /appear in Agent/
    )
    if (source === 'codex' || source === 'claude') {
      expect(
        screen.getByRole('switch', { name: 'Use original project folders' })
      ).toBeChecked()
      fireEvent.click(screen.getAllByText(title)[0])
      fireEvent.click(screen.getByText('Review (1)'))
      await settle()
      expectNoHorizontalOverflow(screen.getByRole('dialog'))
      expect(screen.getByText(workspace.path)).toBeVisible()
      fireEvent.click(screen.getByText('Back'))
      fireEvent.click(screen.getAllByText(title)[0])
    } else {
      expect(screen.queryByText('Use original project folders')).toBeNull()
    }
    fireEvent.click(
      screen.getByText('Organize chats into projects by working folder')
    )
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Question' },
    })
    expect(screen.queryByText('Unrelated')).toBeNull()
    fireEvent.click(screen.getByText('Select all (1)'))
    fireEvent.click(screen.getByText('Import (1)'))
    expect(invoke).toHaveBeenLastCalledWith('import_agent_chats', {
      source,
      ids: ['agent-one'],
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(useThreads.getState().getFilteredThreads('Question')).toEqual([
      thread,
    ])
  }
)
