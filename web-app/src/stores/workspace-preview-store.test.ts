import { beforeEach, describe, expect, it } from 'vitest'
import {
  useWorkspacePreviewStore,
  workspaceRootKey,
} from './workspace-preview-store'

describe('useWorkspacePreviewStore', () => {
  beforeEach(() => {
    useWorkspacePreviewStore.getState().clearViews()
  })

  it('drops removed or replaced roots and forgets deleted conversations', () => {
    const store = useWorkspacePreviewStore.getState()
    const roots = [
      { rootId: 'first', path: '/demo' },
      { rootId: 'second', path: '/notes' },
    ]
    store.enter('a', roots)
    store.setPanel('files')
    for (const root of roots) {
      store.openFile({
        rootId: root.rootId,
        rootPath: root.path,
        relativePath: 'notes.md',
      })
    }
    store.leave('a')
    store.enter('a', [roots[0], { rootId: 'second', path: '/changed' }])
    expect(useWorkspacePreviewStore.getState().activeTabId).toBe(
      'file:first:notes.md'
    )
    store.enter('a', [])
    expect(useWorkspacePreviewStore.getState().tabs).toHaveLength(0)
    store.leave('a')
    store.forget('a')
    store.enter('a', roots)
    expect(useWorkspacePreviewStore.getState().panel).toBeNull()
  })

  it('keeps both files and selects the latest one', () => {
    const store = useWorkspacePreviewStore.getState()
    store.openFile({
      rootId: 'project',
      rootPath: '/workspace',
      relativePath: 'src/index.ts',
    })
    store.openFile({
      rootId: 'project',
      rootPath: '/workspace',
      relativePath: 'README.md',
    })

    expect(useWorkspacePreviewStore.getState().tabs).toEqual([
      expect.objectContaining({ id: 'file:project:src/index.ts' }),
      {
        id: 'file:project:README.md',
        kind: 'file',
        rootId: 'project',
        rootPath: '/workspace',
        relativePath: 'README.md',
        name: 'README.md',
      },
    ])
    expect(useWorkspacePreviewStore.getState().activeTabId).toBe(
      'file:project:README.md'
    )
  })

  it('keeps the artifact alongside files from multiple roots', () => {
    const store = useWorkspacePreviewStore.getState()
    store.openArtifact('Artifact')
    store.openFile({
      rootId: 'project',
      rootPath: '/workspace',
      relativePath: 'one.txt',
    })
    store.openFile({
      rootId: 'external',
      rootPath: '/external',
      relativePath: 'two.txt',
    })

    expect(useWorkspacePreviewStore.getState().tabs).toEqual([
      { id: 'artifact', kind: 'artifact', name: 'Artifact' },
      expect.objectContaining({ id: 'file:project:one.txt' }),
      {
        id: 'file:external:two.txt',
        kind: 'file',
        rootId: 'external',
        rootPath: '/external',
        relativePath: 'two.txt',
        name: 'two.txt',
      },
    ])
    expect(useWorkspacePreviewStore.getState().activeTabId).toBe(
      'file:external:two.txt'
    )
  })

  it('reselects existing files in place and closes to the nearest neighbor', () => {
    const store = useWorkspacePreviewStore.getState()
    const active = () => useWorkspacePreviewStore.getState().activeTabId
    for (const relativePath of ['a', 'b', 'c', 'b']) {
      store.openFile({ rootId: 'root', rootPath: '/workspace', relativePath })
    }
    expect(
      useWorkspacePreviewStore.getState().tabs.map((tab) => tab.name)
    ).toEqual(['a', 'b', 'c'])
    expect(active()).toBe('file:root:b')
    store.selectTab('missing')
    expect(active()).toBe('file:root:b')
    store.closeTab('file:root:b')
    expect(active()).toBe('file:root:c')
    store.closeTab('file:root:c')
    expect(active()).toBe('file:root:a')
    store.closeTab('file:root:a')
    expect(active()).toBeNull()
  })

  it('keeps a single artifact tab and updates its label', () => {
    const store = useWorkspacePreviewStore.getState()
    store.openArtifact('First')
    store.openArtifact('Second')

    expect(useWorkspacePreviewStore.getState().tabs).toEqual([
      { id: 'artifact', kind: 'artifact', name: 'Second' },
    ])
    expect(useWorkspacePreviewStore.getState().activeTabId).toBe('artifact')
  })

  it('uses the filename for Windows workspace paths', () => {
    useWorkspacePreviewStore.getState().openFile({
      rootId: 'windows',
      rootPath: 'C:\\Work\\Atomic-Chat',
      relativePath: 'docs\\README.md',
    })

    expect(useWorkspacePreviewStore.getState().tabs[0]).toMatchObject({
      rootId: 'windows',
      rootPath: 'C:\\Work\\Atomic-Chat',
      relativePath: 'docs\\README.md',
      name: 'README.md',
    })
  })

  it('distinguishes identical relative paths in different roots', () => {
    const store = useWorkspacePreviewStore.getState()
    store.openFile({
      rootId: 'project',
      rootPath: '/workspace',
      relativePath: 'README.md',
    })
    store.openFile({
      rootId: 'external',
      rootPath: '/external',
      relativePath: 'README.md',
    })

    expect(useWorkspacePreviewStore.getState().activeTabId).toBe(
      'file:external:README.md'
    )
  })
})

it('keeps hidden tabs and disclosure choices per task and prunes replaced roots', () => {
  const state = useWorkspacePreviewStore.getState
  state().clearViews()
  const root = { rootId: 'id', path: '/project' }
  const key = workspaceRootKey(root)
  state().enter('task', [root])
  state().setPanel('files')
  state().rememberFolder(key, 'src', true)
  const file = {
    rootId: root.rootId,
    rootPath: root.path,
    relativePath: 'notes.md',
  }
  state().openFile(file)
  state().setPreviewVisible(false)
  state().leave('task')
  state().enter('other', [root])
  expect(state().folders).toEqual({})
  state().leave('other')
  state().enter('task', [root])
  expect(state().preview).toBe('hidden')
  expect(state().folders[key].src).toBe(true)
  state().openFile(file)
  expect(state().tabs).toHaveLength(1)
  expect(state().preview).toBe('front')
  state().enter('task', [{ ...root, path: '/replacement' }])
  state().openFile(file)
  expect(state().tabs).toEqual([])
  expect(state().folders).toEqual({})
  state().openFile({ ...file, rootPath: '/replacement' })
  expect(state().tabs[0]).toMatchObject({ rootPath: '/replacement' })
})
