import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkspacePreviewStore } from './workspace-preview-store'

describe('useWorkspacePreviewStore', () => {
  beforeEach(() => {
    useWorkspacePreviewStore.getState().reset()
  })

  it('keeps both files open and activates the latest one', () => {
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
      expect.objectContaining({ name: 'index.ts' }),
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

  it('restores a pending edit only when the same file reopens', () => {
    const store = useWorkspacePreviewStore.getState()
    const file = { rootId: 'project', rootPath: '/workspace', relativePath: 'draft.ts' }
    store.openFile(file)
    const tab = useWorkspacePreviewStore.getState().tabs[0]
    if (tab.kind !== 'file') throw new Error('Expected file tab')
    const draft = { original: 'old', text: 'edited' }
    useWorkspacePreviewStore.setState({ tabs: [{ ...tab, draft }] })
    store.reset()
    store.openFile({ ...file, rootId: 'another', rootPath: '/other' })
    expect(useWorkspacePreviewStore.getState().tabs[0]).not.toHaveProperty('draft')
    store.openFile(file)
    store.openFile(file)
    expect(useWorkspacePreviewStore.getState().tabs).toHaveLength(2)
    expect(useWorkspacePreviewStore.getState().tabs[1]).toMatchObject({ draft })
    useWorkspacePreviewStore.setState({ tabs: [] })
  })

  it('keeps the artifact tab alongside file tabs', () => {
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
      expect.objectContaining({ name: 'one.txt' }),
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
