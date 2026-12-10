import { afterEach, describe, expect, it, vi } from 'vitest'
import { cachedCatalog, fetchCatalog, searchPackages } from './package-catalog'
import {
  usePackageSelection,
  selectedPackageIds,
  commandNames,
  usablePackage,
  type InstalledPackage,
} from '@/stores/pi-packages'

const entries = Array.from({ length: 12 }, (_, i) => ({
  name: 'pkg-' + i,
  description: 'review',
  downloads: 100 - i,
  version: '1.0.0',
}))
const index = { schemaVersion: 1, generatedAt: '2026-12-09', packages: entries }
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})
describe('Pi package catalog', () => {
  it('limits popular results and finds an exact name across the whole index', () => {
    expect(searchPackages(entries, '', false)).toEqual(entries.slice(0, 8))
    expect(searchPackages(entries, 'PKG-1', false)[0].name).toBe('pkg-1')
    expect(searchPackages(entries, 'review', false)).toHaveLength(12)
    expect(searchPackages(entries, '', true)).toHaveLength(12)
  })
  it('preserves the last usable index on an invalid refresh', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(index))
      .mockResolvedValueOnce(Response.json({ packages: [] }))
    vi.stubGlobal('fetch', fetch)
    await fetchCatalog(new AbortController().signal)
    await expect(fetchCatalog(new AbortController().signal)).rejects.toThrow()
    expect(cachedCatalog()?.index).toEqual(index)
  })
  it('restores a draft selection in its chat and keeps another chat independent', () => {
    const store = usePackageSelection.getState()
    usePackageSelection.setState({ byChat: {} })
    store.setPackage('draft', 'one', true)
    store.handoff(
      'draft',
      'thread',
      usePackageSelection.getState().byChat.draft
    )
    store.setPackage('other', 'one', true)
    store.setPackage('other', 'one', false)
    expect(usePackageSelection.getState().byChat).toEqual({
      thread: ['one'],
      other: [],
    })
    store.forgetPackage('one')
    expect(usePackageSelection.getState().byChat.thread).toEqual([])
  })
  it('defaults to installed packages and carries even an empty draft override into the task', () => {
    usePackageSelection.setState({
      byChat: { existing: [] },
      installedIds: undefined,
    })
    const store = usePackageSelection.getState
    store().syncInstalled(['one'])
    expect(selectedPackageIds(store(), 'existing')).toEqual([])
    expect(selectedPackageIds(store(), 'draft')).toEqual(['one'])
    store().setPackage('draft', 'one', false)
    store().handoff('draft', 'task', store().byChat.draft)
    expect(selectedPackageIds(store(), 'task')).toEqual([])
    store().syncInstalled(['one', 'two'])
    expect(selectedPackageIds(store(), 'task')).toEqual(['two'])
    expect(selectedPackageIds(store(), 'next')).toEqual(['one', 'two'])
    store().syncInstalled(['one'])
    expect(selectedPackageIds(store(), 'task')).toEqual([])
  })
  it('lists offline templates immediately and filters executable commands by active version and mode', () => {
    const p: InstalledPackage = {
      id: 'one',
      directory: 'version',
      name: 'example',
      version: '1.0.0',
      description: '',
      prompts: ['prompts/review.md'],
      skills: [],
      themes: false,
      extensions: true,
    }
    const commands = [
      {
        name: 'review-code',
        source: 'extension',
        sourceInfo: {
          path: '/data/pi-packages/version/npm/extensions/main.ts',
        },
      },
    ]
    expect(commandNames([p], ['one'], commands, false)).toEqual([
      'review',
      'review-code',
    ])
    expect(commandNames([p], ['one'], commands, true)).toEqual(['review'])
    expect(commandNames([p], [], commands, false)).toEqual([])
    expect(usablePackage({ ...p, prompts: [] }, true)).toBe(false)
  })
})
