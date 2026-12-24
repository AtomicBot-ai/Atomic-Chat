import { act, fireEvent, render, screen } from '@testing-library/react'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useAgentMode } from '@/hooks/useAgentMode'
import { taskDraftKey } from '@/lib/pi/navigation'
import {
  expectNoHorizontalOverflow,
  expectOneLine,
  expectSameHeight,
  expectVerticallyCentered,
} from '@/test/layout'
import { page } from '@vitest/browser/context'
import { beforeEach, expect, it, vi } from 'vitest'
import { listAgentWorkspace } from '@/services/agent/tauri'
import { withTranslations, setFontSize, setTheme, settle } from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import type { AgentWorkspaceEntry } from '@/types/agent'
import { AgentWorkspaceFiles } from './AgentWorkspaceFiles'
import {
  ProjectWorkingDirectory,
  TaskWorkspacePicker,
} from './TaskWorkspacePicker'

vi.mock('@/lib/extension', () => ({
  ExtensionManager: {
    getInstance: () => ({
      get: () => ({ listAttachmentsForProject: async () => [] }),
    }),
  },
}))

vi.mock('@/services/agent/tauri', () => ({
  listAgentWorkspace: vi.fn(),
  resolveAgentWorkspacePath: vi.fn(),
  resolveAgentWorkspaceRoot: vi.fn(),
}))

const root = {
  name: 'Start',
  path: '/projects/start',
  rootId: 'root',
  canEdit: true,
}
const props = {
  onClose: vi.fn(),
  onAddExternal: vi.fn(),
  threadId: 'draft',
  refreshKey: 0,
  isGenerating: false,
}
const listing: AgentWorkspaceEntry[] = [
  { kind: 'directory', path: 'src', name: 'src' },
  { kind: 'file', path: 'README.md', name: 'README.md' },
]
const child: AgentWorkspaceEntry = {
  kind: 'file',
  path: 'src/main.ts',
  name: 'main.ts',
}
beforeEach(() => {
  seedServiceHub()
  useWorkspacePreviewStore.getState().clearViews()
  vi.mocked(listAgentWorkspace).mockReset()
})

it('reveals the selected file on return without loading unrelated directories', async () => {
  const list = vi.mocked(listAgentWorkspace)
  list.mockImplementation(async ({ relativePath }) =>
    relativePath
      ? [child]
      : [...listing, { kind: 'directory', name: 'other', path: 'other' }]
  )
  useWorkspacePreviewStore.getState().openFile({
    rootId: root.rootId,
    rootPath: root.path,
    relativePath: child.path,
  })
  render(
    withTranslations(
      <AgentWorkspaceFiles
        {...props}
        workspace={{ primaryRoot: root, externalRoots: [] }}
      />
    )
  )
  const file = await screen.findByRole('button', { name: 'main.ts' })
  expect(file).toHaveAttribute('aria-current', 'true')
  expect(screen.getByRole('button', { name: 'src' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(list.mock.calls.map(([args]) => args.relativePath)).toEqual([
    undefined,
    'src',
  ])
})

it('offers to choose a folder under Project Files before the first send', () => {
  render(
    withTranslations(
      <AgentWorkspaceFiles
        {...props}
        workspace={{ externalRoots: [] }}
        workspacePicker={<TaskWorkspacePicker />}
      />
    )
  )
  const picker = screen.getByRole('button', { name: 'Choose a folder' })
  expect(picker).toHaveTextContent('Choose a folder')
  expect(screen.getByRole('heading', { name: 'Project Files' })).toBeVisible()
  expect(picker.closest('section')).toHaveTextContent('Working directory')
  const addFolder = screen.getByRole('button', { name: 'Add external folder' })
  expect(addFolder).toHaveTextContent('Add external folder')
  fireEvent.click(addFolder)
  expect(props.onAddExternal).toHaveBeenCalledOnce()
  expect(screen.getByText('External').closest('section')).not.toContainElement(
    picker
  )
})

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'keeps expanded file rows in place throughout refresh at %s px',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const list = vi.mocked(listAgentWorkspace)
    list.mockImplementation(async ({ relativePath }) =>
      relativePath ? [child] : listing
    )
    const { container } = render(
      withTranslations(
        <div style={{ width: 260, height: 600 }}>
          <AgentWorkspaceFiles
            {...props}
            workspace={{ primaryRoot: root, externalRoots: [] }}
          />
        </div>
      )
    )
    fireEvent.click(await screen.findByRole('button', { name: 'src' }))
    const file = await screen.findByRole('button', { name: 'main.ts' })
    expect(screen.getByRole('button', { name: 'src' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    fireEvent.click(file)
    expect(file).toHaveAttribute('aria-current', 'true')
    await settle()
    const top = () => screen.getByText('External').getBoundingClientRect().top
    const initialTop = top()
    let completeDirectory!: (files: AgentWorkspaceEntry[]) => void
    list.mockImplementation(({ relativePath }) =>
      relativePath
        ? new Promise((resolve) => {
            completeDirectory = resolve
          })
        : Promise.resolve([...listing].reverse())
    )
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('button', { name: 'Refresh' })
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled()
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6)
    expect(top()).toBe(initialTop)
    await act(async () =>
      completeDirectory([{ ...child, path: 'src/index.ts', name: 'index.ts' }])
    )
    await screen.findByText('index.ts')
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
    expect(top()).toBe(initialTop)
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull()
  }
)

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'shows one selected folder row and keeps its controls visible at %s px',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const folder = {
      ...root,
      name: 'atomic-quantizer-project-with-a-very-long-folder-name',
    }
    const key = taskDraftKey()
    useAgentMode.getState().setPrimaryRoot(key, folder)
    vi.mocked(listAgentWorkspace).mockResolvedValue(listing)
    function Panel() {
      const workspace = useAgentMode((s) => s.workspaces[key])
      return (
        <div style={{ width: 260, height: 600 }}>
          <AgentWorkspaceFiles
            {...props}
            workspace={workspace}
            workspacePicker={<TaskWorkspacePicker />}
          />
        </div>
      )
    }
    const { container } = render(withTranslations(<Panel />))
    await screen.findByText('README.md')
    expect(screen.getAllByText(folder.name)).toHaveLength(1)
    expectOneLine(screen.getByText(folder.name))
    expectNoHorizontalOverflow(container.firstElementChild as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText('README.md')
    expect(useAgentMode.getState().workspaces[key].primaryRoot).toEqual(folder)
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear folder selection' })
    )
    expect(await screen.findByText('Choose a folder')).toBeVisible()
  }
)

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'shows the project working directory name and path at %s px',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    const projectId = 'layout-project'
    const name = 'project-with-a-long-attached-workspace-folder-name'
    useAgentMode.getState().setPrimaryRoot(taskDraftKey(projectId), {
      ...root,
      name,
      path: `/projects/${name}`,
    })
    const { container } = render(
      withTranslations(
        <div style={{ width: 360 }}>
          <ProjectWorkingDirectory projectId={projectId} />
        </div>
      )
    )
    const label = screen.getByText(name)
    await act(() => settle())
    expect(label.getBoundingClientRect().width).toBeGreaterThan(0)
    expectOneLine(label)
    expectOneLine(screen.getByText('/projects/' + name))
    expect(
      screen.getByRole('region', { name: 'Working directory' })
    ).toContainElement(label)
    expectNoHorizontalOverflow(container.firstElementChild as HTMLElement)
    const edit = screen.getByRole('button', { name: 'Edit' })
    const clear = screen.getByRole('button', { name: 'Clear folder selection' })
    expectSameHeight([edit, clear])
    expectVerticallyCentered(edit, clear)
    fireEvent.click(clear)
    expect(screen.queryByText(name)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Choose a folder' })
    ).toBeVisible()
  }
)

it('uses the working root and plan mode for Agent access, independently of external permissions', async () => {
  vi.mocked(listAgentWorkspace).mockResolvedValue([])
  const panel = (canEdit: boolean) =>
    withTranslations(
      <AgentWorkspaceFiles
        {...props}
        workspace={{
          primaryRoot: { ...root, canEdit },
          externalRoots: [
            {
              ...root,
              path: '/reference',
              rootId: 'ref',
              name: 'Reference',
              canEdit: false,
            },
          ],
        }}
      />
    )
  const view = render(panel(true))
  expect(screen.getByText('Agent · Read and write')).toBeVisible()
  expect(screen.getByText('VIEW ONLY')).toBeVisible()
  expect(await screen.findAllByText('Empty folder')).toHaveLength(2)
  act(() => useAgentMode.getState().setPlanMode(props.threadId, true))
  expect(screen.getByText('Agent · Read only')).toBeVisible()
  act(() => useAgentMode.getState().setPlanMode(props.threadId, false))
  view.rerender(panel(false))
  expect(screen.getByText('Agent · Read only')).toBeVisible()
})

it('offers recovery after the first read fails and never reuses a listing for a different path', async () => {
  const recover = vi.fn()
  const list = vi.mocked(listAgentWorkspace)
  list
    .mockRejectedValueOnce(new Error('access denied'))
    .mockResolvedValueOnce(listing)
  const panel = (path: string) =>
    withTranslations(
      <AgentWorkspaceFiles
        {...props}
        workspace={{ primaryRoot: { ...root, path }, externalRoots: [] }}
        recovery={<button onClick={recover}>Choose a folder</button>}
      />
    )
  const view = render(panel('/missing'))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Choose a folder' })
  )
  expect(recover).toHaveBeenCalledOnce()
  view.rerender(panel('/first'))
  const first = await screen.findByRole('button', { name: 'README.md' })
  expect(first).toHaveAttribute('title', '/first/README.md')
  let finish!: (files: AgentWorkspaceEntry[]) => void
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  view.rerender(panel('/second'))
  expect(screen.queryByRole('button', { name: 'README.md' })).toBeNull()
  await act(async () => finish(listing))
  fireEvent.click(await screen.findByRole('button', { name: 'README.md' }))
  expect(useWorkspacePreviewStore.getState().tabs[0]).toMatchObject({
    rootPath: '/second',
    relativePath: 'README.md',
  })
})
