import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import { withTranslations } from '@/test/layout'
import { filterSidebarHistoryThreads } from '@/lib/sidebar-thread-mode'
import { useAgentMode } from '@/hooks/useAgentMode'
import {
  projectBrowserKey,
  taskDraftKey,
  threadRoute,
} from '@/lib/pi/navigation'
import { useThreads } from '@/hooks/useThreads'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { DefaultProjectsService } from '@/services/projects/default'
import { localStorageKey } from '@/constants/localStorage'
import { seedServiceHub, resetServiceHubStore } from '@/test/service-hub'
import { StrictMode } from 'react'
import AgentHistoryCard, { AgentHistoryPrompt } from '../AgentHistoryCard'

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}))

afterEach(() => {
  vi.clearAllMocks()
  useAgentMode.setState({ workspaces: {} })
  useThreadManagementStore.setState({ folders: [] })
  localStorage.removeItem(localStorageKey.threadManagement)
  localStorage.removeItem(localStorageKey.agentHistoryPromptShown)
  resetServiceHubStore()
  useThreads.setState({
    threads: {},
    searchIndex: null,
    currentThreadId: undefined,
  })
})

it('offers import once, without scanning sources or stacking reminders', async () => {
  const prompt = withTranslations(
    <StrictMode>
      <AgentHistoryPrompt>Other reminder</AgentHistoryPrompt>
    </StrictMode>
  )
  const first = render(prompt)
  expect(screen.getByRole('dialog')).toHaveAccessibleName(
    'Import chats from other agents?'
  )
  expect(screen.queryByText('Other reminder')).toBeNull()
  fireEvent.click(screen.getByText('Not now'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Other reminder')).toBeNull()
  first.unmount()
  render(prompt)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Other reminder')).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
})

it('waits for other dialogs to close before offering to choose local chats', async () => {
  const overlay = document.createElement('div')
  overlay.setAttribute('role', 'alertdialog')
  document.body.append(overlay)
  render(withTranslations(<AgentHistoryPrompt />))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    localStorage.getItem(localStorageKey.agentHistoryPromptShown)
  ).toBeNull()
  await act(async () => overlay.remove())
  await screen.findByRole('dialog')
  expect(invoke).not.toHaveBeenCalled()
  vi.mocked(invoke).mockResolvedValueOnce({ chats: [], failed: 0 })
  await act(async () => {
    fireEvent.click(screen.getByText('Claude Code'))
  })
  await screen.findByText('No local chats found for Claude Code.')
  expect(invoke).toHaveBeenCalledExactlyOnceWith('list_agent_chats', {
    source: 'claude',
  })
  fireEvent.click(screen.getByText('Back'))
  expect(screen.getByText('Codex')).toBeVisible()
})

it('skips the offer if the user already imported a chat in settings', () => {
  const imported = {
    id: 'one',
    title: 'Imported',
    updated: 1,
    metadata: { importedFrom: 'pi' },
  }
  useThreads.setState({ threads: { one: imported } })
  render(
    withTranslations(<AgentHistoryPrompt>Other reminder</AgentHistoryPrompt>)
  )
  expect(screen.getByText('Other reminder')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(invoke).not.toHaveBeenCalled()
})

it('distinguishes empty from inaccessible history and closes without importing', async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ chats: [], failed: 0 })
    .mockRejectedValueOnce(new Error('permission denied'))
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Claude Code'))
  await screen.findByText('No local chats found for Claude Code.')
  expect(screen.getByText('Import (0)')).toBeDisabled()
  fireEvent.click(screen.getByText('Cancel'))
  fireEvent.click(screen.getByText('Codex'))
  await screen.findByText('Could not read local chat history.')
  fireEvent.click(screen.getByText('Cancel'))
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual([
    'list_agent_chats',
    'list_agent_chats',
  ])
})

it('keeps the selection for retry and merges only successful imports into the current chats', async () => {
  const local = { id: 'local', title: 'Local chat', updated: 1 }
  const imported = { id: 'one', title: 'Imported chat', updated: 2 }
  useThreads.setState({ threads: { local }, currentThreadId: local.id })
  vi.mocked(invoke)
    .mockResolvedValueOnce({
      chats: [
        { ...imported, imported: false },
        { id: 'two', title: 'Other', updated: 3, imported: false },
      ],
      failed: 0,
    })
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ threads: [imported], skipped: 0, failed: 1 })
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Codex'))
  fireEvent.click(await screen.findByText('Select all (2)'))
  fireEvent.click(screen.getByText('Import (2)'))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(useThreads.getState().threads).toEqual({ local })
  fireEvent.click(screen.getByText('Import (2)'))
  await waitFor(() =>
    expect(toast.warning).toHaveBeenCalledWith(
      'Imported 1 · Skipped 0 · Failed 1'
    )
  )
  expect(useThreads.getState().threads).toEqual({ local, one: imported })
  expect(useThreads.getState().currentThreadId).toBe(local.id)
})

it('selects a whole project, keeps edited chats and excludes unrelated and already filed chats', async () => {
  const projects = new DefaultProjectsService()
  seedServiceHub({ projects })
  const workspace = { key: 'folder-one', name: 'Site', path: '/work/Site' }
  const local = {
    id: 'old',
    title: 'Renamed',
    isFavorite: true,
    updated: 123,
    metadata: { kind: 'agent', importedFrom: 'codex' },
  }
  const other = {
    id: 'elsewhere',
    title: 'Filed',
    updated: 456,
    metadata: {
      kind: 'agent',
      importedFrom: 'codex',
      project: { id: 'another', name: 'Another', updated_at: 1 },
    },
  }
  useThreads.setState({ threads: { old: local, elsewhere: other } })
  const chat = {
    id: 'new',
    title: 'New chat',
    updated: 123,
    imported: false,
    workspace,
  }
  vi.mocked(invoke)
    .mockResolvedValueOnce({
      chats: [
        chat,
        { ...chat, id: 'old', imported: true, title: 'Original title' },
        { ...chat, id: 'elsewhere', imported: true, title: 'Filed' },
        {
          ...chat,
          id: 'different',
          workspace: {
            ...workspace,
            key: 'folder-two',
            path: '/personal/Site',
          },
        },
      ],
      failed: 0,
    })
    .mockImplementationOnce(async (_, args) => {
      const [folder] = await projects.getProjects()
      const project = {
        id: folder.id,
        name: folder.name,
        updated_at: folder.updated_at,
      }
      expect(args).toEqual({
        source: 'codex',
        ids: ['new', 'old'],
        projects: { new: project, old: project },
      })
      return {
        threads: [
          {
            id: 'new',
            title: 'New chat',
            updated: 123,
            metadata: { kind: 'agent', project },
          },
        ],
        organized: ['old'],
        skipped: 0,
        failed: 0,
      }
    })
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Codex'))
  await screen.findByText('Add to project')
  fireEvent.click(screen.getByText('Use original project folders'))
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'work/Site' },
  })
  expect(screen.queryByText('/personal/Site')).toBeNull()
  fireEvent.click(screen.getByText('/work/Site'))
  fireEvent.click(screen.getByText('Import (2)'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const folders = useThreadManagementStore.getState().folders
  expect(folders).toHaveLength(1)
  expect(folders[0]).toMatchObject({
    name: 'Site',
    importedWorkspace: 'folder-one',
  })
  expect(JSON.stringify(folders)).not.toContain('/work/')
  const { threads } = useThreads.getState()
  expect(threads.old).toMatchObject(local)
  expect(threads.old.metadata?.project?.id).toBe(folders[0].id)
  expect(threads.new.metadata?.project?.id).toBe(folders[0].id)
  expect(threads.elsewhere).toEqual(other)
})

it('adds only an Agent session and leaves a previous Chat import untouched', async () => {
  const local = {
    id: 'claude-one',
    title: 'Edited locally',
    updated: 1,
    metadata: { importedFrom: 'claude' },
  }
  useThreads.setState({ threads: { [local.id]: local } })
  const task = {
    id: 'agent-claude-one',
    title: 'Original',
    updated: 1,
    metadata: {
      kind: 'agent',
      importedFrom: 'claude',
      agent: { cwd: '', sessionFile: 'saved.jsonl' },
    },
  }
  vi.mocked(invoke)
    .mockResolvedValueOnce({
      chats: [
        { id: task.id, title: task.title, updated: 1, imported: false },
        {
          id: 'agent-claude-two',
          title: 'Existing',
          updated: 2,
          imported: true,
        },
      ],
      failed: 0,
    })
    .mockResolvedValueOnce({ threads: [task], failed: 0, skipped: 0 })
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Claude Code'))
  await screen.findByText('Already imported')
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByText('Select all (1)'))
  fireEvent.click(screen.getByText('Import (1)'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(invoke).toHaveBeenLastCalledWith('import_agent_chats', {
    source: 'claude',
    ids: [task.id],
  })
  const { threads } = useThreads.getState()
  expect(filterSidebarHistoryThreads(Object.values(threads), 'chat')).toEqual([
    local,
  ])
  expect(filterSidebarHistoryThreads(Object.values(threads), 'agent')).toEqual([
    task,
  ])
  expect(threadRoute(threads[task.id])).toBe('/agent/$threadId')
})

it('shares projects across agents after rename and disambiguates same-name folders', async () => {
  const projects = new DefaultProjectsService()
  const original = await projects.addProject('Site', 'assistant')
  const workspace = { key: 'one', name: 'Site' }
  const folders = await projects.ensureImportedProjects([
    workspace,
    workspace,
    { key: 'two', name: 'site' },
  ])
  expect(folders.map((folder) => folder.name)).toEqual([
    'Site',
    'Site (2)',
    'site (3)',
  ])
  expect(folders[0]).toEqual(original)
  await projects.updateProject(folders[1].id, 'Published')
  const reloaded = await new DefaultProjectsService().ensureImportedProjects([
    workspace,
  ])
  expect(reloaded).toHaveLength(3)
  expect(reloaded[1]).toMatchObject({ id: folders[1].id, name: 'Published' })
})

it('does not publish chats into an unreadable project registry', async () => {
  const projects = new DefaultProjectsService()
  seedServiceHub({ projects })
  localStorage.setItem(localStorageKey.threadManagement, 'invalid')
  vi.mocked(invoke).mockResolvedValueOnce({
    chats: [
      {
        id: 'a',
        title: 'Example',
        updated: 1,
        imported: false,
        workspace: { name: 'App', key: 'k', path: '/app' },
      },
    ],
    failed: 0,
  })
  render(withTranslations(<AgentHistoryCard />))
  await act(async () => {
    fireEvent.click(screen.getByText('Claude Code'))
  })
  fireEvent.click(screen.getByText('Use original project folders'))
  fireEvent.click(screen.getByText('Example'))
  await act(async () => {
    fireEvent.click(screen.getByText('Import (1)'))
  })
  expect(toast.error).toHaveBeenCalled()
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem(localStorageKey.threadManagement)).toBe('invalid')
  fireEvent.click(screen.getByText('Cancel'))
})

it('reviews original folders before linking new and already filed Codex chats', async () => {
  const projects = new DefaultProjectsService()
  seedServiceHub({ projects })
  const workspace = { key: 'repo', name: 'Repo', path: '/work/Repo' }
  const folders = await projects.ensureImportedProjects([workspace])
  useThreadManagementStore.setState({ folders })
  const { id, name, updated_at } = folders[0]
  const project = { id, name, updated_at }
  const metadata = {
    project,
    kind: 'agent',
    importedFrom: 'codex',
    agent: { cwd: '', sessionFile: 'old.jsonl' },
    piAllowed: ['previous'],
  }
  const old = { id: 'old', title: 'Edited locally', updated: 1, metadata }
  const manual = {
    ...old,
    id: 'manual',
    metadata: { ...metadata, agent: { cwd: '/chosen' } },
  }
  useThreads.setState({ threads: { old, manual } })
  const root = { rootId: 'repo', name, path: workspace.path }
  const chat = {
    title: 'Fresh',
    updated: 1,
    workspace,
    imported: false,
    id: 'new',
  }
  vi.mocked(invoke)
    .mockResolvedValueOnce({
      chats: [
        chat,
        { ...chat, id: 'old', imported: true, title: 'Original' },
        { ...chat, id: 'manual', imported: true, title: 'Manual' },
      ],
      failed: 0,
    })
    .mockResolvedValueOnce({
      threads: [
        {
          id: 'new',
          title: 'Fresh',
          updated: 1,
          metadata: { project, agent: { cwd: root.path } },
        },
      ],
      organized: ['old'],
      linked: { old: root, new: root },
      skipped: 0,
      failed: 0,
    })
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Codex'))
  expect(
    await screen.findByRole('switch', { name: 'Use original project folders' })
  ).toBeChecked()
  fireEvent.click(screen.getByText('Select all (2)'))
  fireEvent.click(screen.getByText('Review (2)'))
  expect(screen.getAllByText(workspace.path)).toHaveLength(1)
  expect(invoke).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Allow and import'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const destination = { ...project, workspacePath: workspace.path }
  expect(invoke).toHaveBeenLastCalledWith('import_agent_chats', {
    source: 'codex',
    ids: ['new', 'old'],
    projects: { new: destination, old: destination },
  })
  const { threads } = useThreads.getState()
  expect(threads.old).toEqual({
    ...old,
    metadata: {
      ...metadata,
      agent: { ...metadata.agent, cwd: root.path },
      piAllowed: [],
    },
  })
  expect(threads.manual).toEqual(manual)
  expect(threads.new.metadata?.agent?.cwd).toBe(root.path)
  expect(
    useAgentMode.getState().getWorkspace(projectBrowserKey(id)).primaryRoot
  ).toEqual({ ...root, canEdit: false })
  expect(useAgentMode.getState().getWorkingDir(taskDraftKey(id))).toBe(
    root.path
  )
})

it('preserves a custom project folder and reports unavailable Claude folders', async () => {
  const projects = new DefaultProjectsService()
  seedServiceHub({ projects })
  const workspace = { key: 'repo', name: 'Repo', path: '/work/Repo' }
  const missing = { key: 'gone', name: 'Gone', path: '/work/Gone' }
  const [repo, gone] = await projects.ensureImportedProjects([
    workspace,
    missing,
  ])
  const key = taskDraftKey(repo.id)
  useAgentMode.getState().setWorkingDir(key, '/manual')
  const chats = [workspace, missing].map((w) => ({
    id: w.key,
    title: w.name,
    updated: 1,
    workspace: w,
    imported: false,
  }))
  vi.mocked(invoke)
    .mockResolvedValueOnce({ chats, failed: 0 })
    .mockResolvedValueOnce({
      threads: chats,
      organized: [],
      linked: { repo: { rootId: 'repo', path: workspace.path, name: 'Repo' } },
      skipped: 0,
      failed: 0,
      unavailable: 1,
    })
  render(withTranslations(<AgentHistoryCard />))
  fireEvent.click(screen.getByText('Claude Code'))
  expect(
    await screen.findByRole('switch', { name: 'Use original project folders' })
  ).toBeChecked()
  fireEvent.click(screen.getByText('Select all (2)'))
  fireEvent.click(screen.getByText('Review (2)'))
  fireEvent.click(screen.getByText('Allow and import'))
  await waitFor(() => expect(toast.warning).toHaveBeenCalled())
  expect(useAgentMode.getState().getWorkingDir(key)).toBe('/manual')
  expect(
    useAgentMode.getState().getWorkingDir(taskDraftKey(gone.id))
  ).toBeUndefined()
})
