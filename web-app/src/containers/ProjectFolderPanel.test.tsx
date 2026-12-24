import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAgentMode } from '@/hooks/useAgentMode'
import { projectBrowserKey, taskDraftKey } from '@/lib/pi/navigation'
import { composerThreadKey } from '@/lib/composer-thread-key'
import {
  listAgentWorkspace,
  resolveAgentWorkspaceRoot,
} from '@/services/agent/tauri'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { seedServiceHub } from '@/test/service-hub'
import { withTranslations } from '@/test/layout'
import type { AgentWorkspaceEntry } from '@/types/agent'
import { ProjectFolderPanel } from './ProjectFolderPanel'

vi.mock('@/services/agent/tauri', () => ({
  listAgentWorkspace: vi.fn(),
  resolveAgentWorkspaceRoot: vi.fn(),
}))

const pick = vi.fn()
const list = vi.mocked(listAgentWorkspace)
const resolve = vi.mocked(resolveAgentWorkspaceRoot)
const preview = useWorkspacePreviewStore.getState
const root = { rootId: 'first', path: '/first', name: 'First' }
const file = (name: string): AgentWorkspaceEntry => ({
  name,
  path: name,
  kind: 'file',
})
const panel = (id = 'p') =>
  withTranslations(
    <ProjectFolderPanel key={id} projectId={id} onClose={vi.fn()} />
  )
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => {
  vi.resetAllMocks()
  useAgentMode.getState().clearAll()
  preview().clearViews()
  seedServiceHub({ dialog: { open: pick, save: vi.fn() } })
  pick.mockResolvedValue(root.path)
  resolve.mockResolvedValue(root)
  list.mockResolvedValue([])
})

it('remembers a local folder only for this project and never passes it to either composer', async () => {
  list.mockResolvedValue([file('notes.txt')])
  const view = render(panel())
  expect(list).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(button('Choose local folder'))
  })
  expect(await screen.findByText('notes.txt')).toBeVisible()
  expect(screen.getByText('Only visible to you')).toBeVisible()
  expect(pick).toHaveBeenCalledWith({ directory: true, multiple: false })
  expect(resolve).toHaveBeenCalledWith('/first')
  const store = useAgentMode.getState()
  expect(store.getWorkspace(projectBrowserKey('p')).primaryRoot).toEqual({
    ...root,
    canEdit: false,
  })
  expect(store.getDraftState(taskDraftKey('p')).workspace).toBeUndefined()
  expect(
    store.getDraftState(composerThreadKey({ isComposer: true, projectId: 'p' }))
      .workspace
  ).toBeUndefined()
  view.rerender(panel('other'))
  expect(screen.queryByText('notes.txt')).toBeNull()
  expect(button('Choose local folder')).toBeEnabled()
  view.rerender(panel())
  expect(await screen.findByText('notes.txt')).toBeVisible()
  pick.mockResolvedValueOnce(null)
  await act(async () => {
    fireEvent.click(button('Change folder'))
  })
  expect(button('First')).toBeVisible()
  expect(resolve).toHaveBeenCalledTimes(1)
})

it('loads nested folders lazily, sorts naturally and opens scoped preview tabs', async () => {
  list
    .mockResolvedValueOnce([
      file('10.txt'),
      file('2.txt'),
      { name: 'src', path: 'src', kind: 'directory' },
    ])
    .mockResolvedValueOnce([{ ...file('index.ts'), path: 'src/index.ts' }])
  render(panel())
  await act(async () => {
    fireEvent.click(button('Choose local folder'))
  })
  await screen.findByText('src')
  expect(list).toHaveBeenCalledTimes(1)
  expect(
    screen
      .getAllByRole('button')
      .slice(-3)
      .map((el) => el.textContent)
  ).toEqual(['src', '2.txt', '10.txt'])
  fireEvent.click(button('src'))
  fireEvent.click(await screen.findByRole('button', { name: 'index.ts' }))
  expect(list).toHaveBeenLastCalledWith({
    rootId: 'first',
    rootPath: '/first',
    relativePath: 'src',
  })
  expect(preview().tabs[0]).toMatchObject({
    kind: 'file',
    rootId: 'first',
    rootPath: '/first',
    relativePath: 'src/index.ts',
  })
  expect(button('index.ts')).toHaveAttribute('aria-current', 'true')
  fireEvent.click(button('2.txt'))
  expect(button('index.ts')).not.toHaveAttribute('aria-current')
  expect(preview().tabs).toHaveLength(2)
  fireEvent.click(button('src'))
  fireEvent.click(button('src'))
  expect(list).toHaveBeenCalledTimes(2)
})

it('reveals the selected nested file after remounting a project browser', async () => {
  useAgentMode
    .getState()
    .setPrimaryRoot(projectBrowserKey('p'), { ...root, canEdit: false })
  preview().openFile({
    rootId: root.rootId,
    rootPath: root.path,
    relativePath: 'src/index.ts',
  })
  list
    .mockResolvedValueOnce([{ name: 'src', path: 'src', kind: 'directory' }])
    .mockResolvedValueOnce([{ ...file('index.ts'), path: 'src/index.ts' }])
  render(panel())
  expect(
    await screen.findByRole('button', { name: 'index.ts' })
  ).toHaveAttribute('aria-current', 'true')
  expect(button('src')).toHaveAttribute('aria-expanded', 'true')
})

it('drops stale listings and previous folder tabs when switching roots', async () => {
  let finish!: (entries: AgentWorkspaceEntry[]) => void
  list
    .mockResolvedValueOnce([
      file('notes.txt'),
      { name: 'src', path: 'src', kind: 'directory' },
    ])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce([file('new.md')])
  render(panel())
  await act(async () => {
    fireEvent.click(button('Choose local folder'))
  })
  fireEvent.click(await screen.findByRole('button', { name: 'notes.txt' }))
  fireEvent.click(button('src'))
  pick.mockResolvedValueOnce('/second')
  resolve.mockResolvedValueOnce({
    rootId: 'second',
    name: 'Second',
    path: '/second',
  })
  await act(async () => {
    fireEvent.click(button('Change folder'))
  })
  expect(await screen.findByText('new.md')).toBeVisible()
  await act(async () => finish([file('old.md')]))
  expect(screen.queryByText('old.md')).toBeNull()
  expect(screen.queryByText('notes.txt')).toBeNull()
  expect(preview().tabs).toEqual([])
})

it('allows recovery from an unreadable root and shows an empty directory', async () => {
  list.mockRejectedValueOnce(new Error('missing directory'))
  render(panel())
  await act(async () => {
    fireEvent.click(button('Choose local folder'))
  })
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('Could not load')
  )
  expect(button('Choose a folder')).toBeEnabled()
  fireEvent.click(button('Refresh'))
  expect(await screen.findByText('Empty folder')).toBeVisible()
})

it('ignores a picker reply after leaving the project', async () => {
  let finish!: (path: string) => void
  pick.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const view = render(panel())
  fireEvent.click(button('Choose local folder'))
  expect(button('Choose local folder')).toBeDisabled()
  view.rerender(panel('other'))
  await act(async () => finish('/first'))
  expect(resolve).not.toHaveBeenCalled()
  expect(useAgentMode.getState().workspaces).toEqual({})
})
