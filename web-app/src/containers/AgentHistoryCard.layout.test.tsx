import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useThreads } from '@/hooks/useThreads'
import { SettingsCategoryContext } from '@/lib/settings-context'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectSameHeight,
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

it.each([
  [1024, XL_FONT_SIZE, 'dark', 'Codex', 'codex'],
  [1280, DEFAULT_FONT_SIZE, 'light', 'Claude Code', 'claude'],
] as const)(
  'imports only selected chats at %i px',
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
          className="settings-category-body"
          style={{ marginLeft: 256, padding: 16 }}
        >
          <SettingsCategoryContext.Provider value="Chat history">
            <AgentHistoryCard />
          </SettingsCategoryContext.Provider>
        </div>
      )
    )
    expect(invoke).not.toHaveBeenCalled()
    screen.getByRole('heading', { name: 'Import', level: 3 })
    const rows = screen.getAllByRole('button')
    expect(rows.map((row) => row.textContent)).toEqual(['Codex', 'Claude Code'])
    expectSameHeight(rows)
    for (const row of rows) {
      const logo = row.querySelector('div img, div svg')!
      expect(logo.getBoundingClientRect().width).toBeGreaterThan(0)
      expectVerticallyCentered(logo, row.querySelector('span')!)
    }
    expectNoHorizontalOverflow(container)
    fireEvent.click(screen.getByRole('button', { name: agent }))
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
    fireEvent.click(screen.getByRole('switch'))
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
