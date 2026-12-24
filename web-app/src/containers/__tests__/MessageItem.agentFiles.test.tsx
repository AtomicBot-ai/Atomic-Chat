import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UIMessage } from 'ai'
import { MessageItem } from '../MessageItem'
import { AgentWorkspacePreview } from '../AgentWorkspacePreview'
import {
  listAgentWorkspace,
  readAgentWorkspaceText,
} from '@/services/agent/tauri'
import { seedServiceHub } from '@/test/service-hub'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { groupPiSteps, messageToUi } from '@/lib/pi/protocol'

vi.mock('@/services/agent/tauri', () => ({
  listAgentWorkspace: vi.fn(),
  readAgentWorkspaceText: vi.fn(async () => ({
    path: 'docs/My Notes.md',
    content: '# Workspace notes',
    truncated: false,
  })),
  statAgentWorkspaceFile: vi.fn(async () => ({
    absolutePath: '/work/docs/My Notes.md',
  })),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: (select: (s: unknown) => unknown) =>
    select({ selectedModel: undefined }),
}))

const workspace = {
  primaryRoot: { rootId: 'work', path: '/work', name: 'work', canEdit: true },
  externalRoots: [
    {
      rootId: 'docs',
      path: String.raw`\\?\D:\docs`,
      name: 'docs',
      canEdit: false,
    },
  ],
}
const windows = {
  primaryRoot: {
    rootId: 'win',
    path: String.raw`\\?\C:\Users\Misha\My Project`,
    name: 'My Project',
    canEdit: true,
  },
  externalRoots: [
    {
      rootId: 'share',
      path: String.raw`\\?\UNC\Office\Team\Docs`,
      name: 'Docs',
      canEdit: false,
    },
  ],
}
const agentFiles = { threadId: 'task', workspace, docked: true }
const preview = useWorkspacePreviewStore.getState
const openPath = vi.fn(async () => {})
beforeEach(() => {
  vi.mocked(listAgentWorkspace).mockReset().mockResolvedValue([])
  openPath.mockClear()
  seedServiceHub({
    opener: { openPath, open: vi.fn(), revealItemInDir: vi.fn() },
  })
  preview().enter('task', [workspace.primaryRoot, ...workspace.externalRoots])
})
afterEach(() => {
  cleanup()
  preview().clearViews()
})

function reply(
  text: string,
  tools: UIMessage['parts'] = [],
  files = agentFiles
) {
  const assistant = messageToUi(
    { role: 'assistant', timestamp: 2, content: text },
    'reply'
  )!
  const [message] = groupPiSteps([
    { id: 'ops', role: 'assistant', parts: tools },
    assistant,
  ])
  return (
    <MessageItem
      agentFiles={files}
      message={message}
      isFirstMessage={false}
      isLastMessage
      status="ready"
      hideActions
    />
  )
}

it('opens scoped Markdown in the file viewer and only uses the OS via its explicit action', async () => {
  render(
    <>
      {reply(
        'Updated [the notes](docs/My%20Notes.md) and [the budget](D:/docs/budget.xlsx).'
      )}
      <AgentWorkspacePreview showFileActions />
    </>
  )
  const notes = screen.getByRole('link', { name: 'the notes' })
  fireEvent.click(notes)
  expect(
    await screen.findByRole('heading', { name: 'Workspace notes' })
  ).toBeInTheDocument()
  expect(readAgentWorkspaceText).toHaveBeenCalledWith({
    rootId: 'work',
    rootPath: '/work',
    relativePath: 'docs/My Notes.md',
  })
  expect(openPath).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole('button', { name: 'chat:attachmentPreview.open' })
  )
  await vi.waitFor(() =>
    expect(openPath).toHaveBeenCalledWith('/work/docs/My Notes.md')
  )
})

it('reuses tabs for relative, absolute and restored links across attached roots', () => {
  render(
    reply(
      '[A](./a.md) [B](D:/docs/b.xlsx) [Again](/work/a.md) [Saved](https://atomic.local/open-file?path=%2Fwork%2Fa.md)'
    )
  )
  for (const name of ['A', 'B', 'Again', 'Saved']) {
    fireEvent.click(screen.getByRole('link', { name }))
  }
  expect(preview().tabs).toMatchObject([
    { rootId: 'work', relativePath: 'a.md' },
    { rootId: 'docs', relativePath: 'b.xlsx' },
  ])
  expect(preview().activeTabId).toBe(preview().tabs[0].id)
  expect(openPath).not.toHaveBeenCalled()
})

it('keeps unavailable file targets inert and leaves web links external', () => {
  render(
    reply(
      '[Sibling](/work-old/a.md) [Escape](%2e%2e/out.md) [Bad](a%0.md) [Outside](https://atomic.local/open-file?path=%2Fprivate%2Fa.md) [Site](https://example.org/a.md)'
    )
  )
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Site' })).toHaveAttribute(
    'target',
    '_blank'
  )
  expect(screen.getByText('Outside')).toBeInTheDocument()
  expect(preview().tabs).toHaveLength(0)
  expect(openPath).not.toHaveBeenCalled()
})

it('links unambiguous tool paths in prose and inline code, leaving examples and existing links alone', () => {
  const tools = ['/work/docs/guide.md', 'a/data.csv', 'b/data.csv'].map(
    (path) => ({
      type: 'tool-write' as const,
      toolCallId: path,
      state: 'output-available' as const,
      input: { path },
      output: 'Saved',
    })
  )
  render(
    reply(
      'Updated guide.md and `a/data.csv`. data.csv myguide.md guide.md.bak [guide.md](https://example.org/)\n\n```text\nguide.md\n```',
      tools
    )
  )
  expect(screen.getAllByRole('link')).toHaveLength(3)
  fireEvent.click(screen.getByRole('link', { name: 'data.csv' }))
  expect(preview().tabs).toMatchObject([{ relativePath: 'a/data.csv' }])
  expect(screen.getAllByRole('link', { name: 'guide.md' })[1]).toHaveAttribute(
    'href',
    'https://example.org/'
  )
})

it('does not open a file from a stale conversation or an unavailable root', () => {
  const view = render(reply('[Details](docs/notes.md)'))
  const details = screen.getByRole('link', { name: 'Details' })
  preview().enter('other', [workspace.primaryRoot])
  fireEvent.click(details)
  expect(preview().tabs).toHaveLength(0)
  view.rerender(
    <MessageItem
      message={{
        id: 'reply',
        role: 'assistant',
        parts: [{ type: 'text', text: '[Details](docs/notes.md)' }],
      }}
      agentFiles={{ threadId: 'other', docked: true }}
      isFirstMessage={false}
      isLastMessage
      status="ready"
      hideActions
    />
  )
  expect(screen.queryByRole('link')).toBeNull()
  expect(openPath).not.toHaveBeenCalled()
})

it('renders file URLs with raw spaces and ordinary file URLs as two clean links even with tool mentions', async () => {
  const paths = ['Project notes.md', 'onboarding.csv']
  vi.mocked(listAgentWorkspace).mockResolvedValue(
    paths.map((path) => ({ path, name: path, kind: 'file' }))
  )
  const { container } = render(
    reply(
      [
        '**Files**',
        '',
        '- **Notes**: [Project notes.md](file:///work/Project notes.md)',
        '- **Table**: [onboarding.csv](file:///work/onboarding.csv)',
      ].join('\n'),
      paths.map((path) => ({
        type: 'tool-read',
        toolCallId: path,
        state: 'output-available',
        input: { path },
        output: 'Contents',
      }))
    )
  )
  expect(container.textContent).not.toMatch(/file:|\[|\]/)
  expect(screen.getAllByRole('link')).toHaveLength(2)
  for (const name of paths) {
    await act(async () => fireEvent.click(screen.getByRole('link', { name })))
    expect(preview().panel).toBe('files')
    expect(
      preview().tabs.find((t) => t.id === preview().activeTabId)?.name
    ).toBe(name)
  }
  expect(openPath).not.toHaveBeenCalled()
})

it('preserves descriptive labels without tool metadata and keeps nonlocal or escaping URLs inert', () => {
  render(
    reply(
      '[My notes](file:///work/My notes.md) [Budget](file:///D:/docs/Cost%20sheet.csv) [Folder](docs/My notes.md) [Server](file://host/work/file.md) [Other](file:///elsewhere/My notes.md) [Up](file:///work/%2E%2E/file.md)'
    )
  )
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    'My notes',
    'Budget',
    'Folder',
  ])
  fireEvent.click(screen.getByRole('link', { name: 'Budget' }))
  expect(preview().tabs).toMatchObject([
    { rootId: 'docs', relativePath: 'Cost sheet.csv' },
  ])
  expect(openPath).not.toHaveBeenCalled()
})

it('leaves only the preview open when the file is absent from the parent listing', async () => {
  render(reply('[Notes](docs/notes.md)'))
  const link = screen.getByRole('link', { name: 'Notes' })
  await act(async () => fireEvent.click(link))
  expect(listAgentWorkspace).toHaveBeenCalledWith({
    rootId: 'work',
    rootPath: '/work',
    relativePath: 'docs',
  })
  expect(preview().panel).toBeNull()
  expect(preview().tabs).toMatchObject([{ relativePath: 'docs/notes.md' }])
  vi.mocked(listAgentWorkspace).mockRejectedValueOnce(new Error('Unavailable'))
  await act(async () => fireEvent.click(link))
  expect(preview().panel).toBeNull()
})

it('does not open a stale tree after the user switches tabs', async () => {
  let finish!: () => void
  vi.mocked(listAgentWorkspace).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve([{ name: 'first.md', path: 'first.md', kind: 'file' }])
      })
  )
  render(reply('[First](first.md) [Second](second.md)'))
  fireEvent.click(screen.getByRole('link', { name: 'First' }))
  fireEvent.click(screen.getByRole('link', { name: 'Second' }))
  await act(async () => finish())
  expect(preview().panel).toBeNull()
})

it('previews Windows drive links, matches the native tree and reuses tabs across spelling variants', async () => {
  const relativePath = 'Reports/Project notes.md'
  const root = windows.primaryRoot
  preview().enter('task', [root])
  vi.mocked(listAgentWorkspace).mockResolvedValue([
    { name: 'Project notes.md', path: relativePath, kind: 'file' },
  ])
  render(
    <>
      {reply(
        [
          '[First](file:///c:/users/misha/My Project/REPORTS/Project notes.md)',
          String.raw`[Second](C:\Users\Misha\My Project\Reports\Project notes.md)`,
          '[Third](file://C:/Users/Misha/My%20Project/Reports/Project%20notes.md)',
          String.raw`[Fourth](Reports\Project%20notes.md)`,
          String.raw`[Fifth](\\?\C:\Users\Misha\My%20Project\Reports\Project%20notes.md)`,
        ].join(' '),
        [],
        { ...agentFiles, workspace: windows }
      )}
      <AgentWorkspacePreview showFileActions />
    </>
  )
  for (const name of ['First', 'Second', 'Third', 'Fourth', 'Fifth']) {
    await act(async () => fireEvent.click(screen.getByRole('link', { name })))
    expect(preview().panel).toBe('files')
    expect(preview().tabs).toHaveLength(1)
  }
  expect(
    await screen.findByRole('heading', { name: 'Workspace notes' })
  ).toBeInTheDocument()
  expect(readAgentWorkspaceText).toHaveBeenLastCalledWith({
    rootId: 'win',
    rootPath: root.path,
    relativePath,
  })
  expect(openPath).not.toHaveBeenCalled()
})

it.each([
  [String.raw`C:\Users\Misha\My Project\C#\guide.md`, 'C#/guide.md'],
  ['C:/Users/Misha/My%20Project/C%23/guide.md', 'C#/guide.md'],
  ['C:/Users/Misha/My%20Project/test.ts:42', 'test.ts'],
  ['Reports/test.ts:42:7', 'Reports/test.ts'],
  ['test.ts#L42', 'test.ts'],
])('opens the intended Windows file for %s', async (path, relativePath) => {
  preview().enter('task', [windows.primaryRoot])
  render(
    reply('[Note](' + path + ')', [], { ...agentFiles, workspace: windows })
  )
  await act(async () =>
    fireEvent.click(screen.getByRole('link', { name: 'Note' }))
  )
  expect(preview().tabs).toMatchObject([{ relativePath }])
})

it('only resolves UNC links to an attached share and never treats other drives as local files', async () => {
  const root = windows.externalRoots[0]
  preview().enter('task', [windows.primaryRoot, root])
  vi.mocked(listAgentWorkspace).mockResolvedValue([
    { name: 'Guide.md', path: 'Guide.md', kind: 'file' },
  ])
  const { container } = render(
    reply(
      [
        '[Network](file://office/team/docs/Guide.md)',
        '[Share](//Office/Team/Docs/Guide.md)',
        String.raw`[UNC](\\Office\Team\Docs\Guide.md)`,
        String.raw`[Canonical](\\?\UNC\Office\Team\Docs\Guide.md)`,
        '[Other](file://office/other/docs/Guide.md)',
        '[Sibling](file://office/team/docs2/Guide.md)',
        '[Outside](file:///C:/Users/Misha/My%20Project/..%5Cprivate.md)',
        '[Wrong drive](E:/Docs/Guide.md)',
        '[Traversal](..:42)',
      ].join(' '),
      [],
      { ...agentFiles, workspace: windows }
    )
  )
  expect(screen.getAllByRole('link').map((n) => n.textContent)).toEqual([
    'Network',
    'Share',
    'UNC',
    'Canonical',
  ])
  expect(container.textContent).not.toContain('[blocked]')
  for (const name of ['Network', 'Share', 'UNC', 'Canonical']) {
    await act(async () => fireEvent.click(screen.getByRole('link', { name })))
    expect(preview().tabs).toMatchObject([
      { rootId: 'share', rootPath: root.path, relativePath: 'Guide.md' },
    ])
  }
  expect(preview().panel).toBe('files')
})

it.each([
  String.raw`C:\Users\Misha\My%20Project\.config\settings.json`,
  String.raw`C:\Users\Misha\My Project\.config\settings.json`,
  String.raw`.\.config\settings.json`,
])('keeps separators before punctuation in %s on Windows', (destination) => {
  preview().enter('task', [windows.primaryRoot])
  render(
    reply(
      `[Settings](${destination})`,
      [],
      { ...agentFiles, workspace: windows }
    )
  )
  fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
  expect(preview().tabs).toMatchObject([
    { rootId: 'win', relativePath: '.config/settings.json' },
  ])
})

it('opens an attached text snapshot in a tab without reading a native path', async () => {
  const message: UIMessage = {
    id: 'user-1',
    role: 'user',
    parts: [{ type: 'text', text: 'Review these notes' }],
    metadata: {
      piAttachments: {
        documents: [{ name: 'notes.txt', inlineContent: 'Saved input', path: '/outside/file' }],
        images: [],
      },
    },
  }
  vi.mocked(readAgentWorkspaceText).mockClear()
  render(
    <>
      <MessageItem agentFiles={agentFiles} message={message} isFirstMessage isLastMessage status="ready" hideActions />
      <AgentWorkspacePreview />
    </>
  )
  const card = screen.getByRole('button', { name: /notes.txt.*attached.*11 B/i })
  fireEvent.click(card)
  expect(await screen.findByText('Saved input')).toBeInTheDocument()
  expect(preview().tabs[0]).toMatchObject({name:'notes.txt',kind:'attachment'})
  expect(preview().tabs[0]).not.toHaveProperty('path')
  expect(readAgentWorkspaceText).not.toHaveBeenCalled()
  expect(openPath).not.toHaveBeenCalled()
})
