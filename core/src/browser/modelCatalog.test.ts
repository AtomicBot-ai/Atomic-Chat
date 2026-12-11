import { beforeEach, expect, it, vi } from 'vitest'
import {
  atomicModelCatalogBaseline,
  atomicModelCatalogSnapshot,
  atomicModelCatalogStatus,
  clearAtomicModelCatalogCache,
  configureAtomicModelCatalogSource,
  loadAtomicModelCatalog,
} from './modelCatalog'
import { ATOMIC_MODEL_CATALOG_URL } from './catalogProtocol'
beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  })
  clearAtomicModelCatalogCache()
})
it('isolates override catalogs from production in memory and persisted storage', async () => {
  const dev = { ...atomicModelCatalogBaseline(), updated_at: '2026-11-01T00:00:00Z' }
  const production = { ...atomicModelCatalogBaseline(), updated_at: '2026-11-02T00:00:00Z' }
  const remote = vi.fn(async () => new Response(JSON.stringify(production)))
  const url = 'file:///tmp/dev-catalog.json'
  await loadAtomicModelCatalog({ url, fetch: async () => new Response(JSON.stringify(dev)) })
  expect(await loadAtomicModelCatalog({ fetch: remote })).toEqual(production)
  expect(remote).toHaveBeenCalledTimes(1)
  expect(atomicModelCatalogSnapshot({ url })).toEqual(dev)
  expect(atomicModelCatalogSnapshot()).toEqual(production)
  expect(atomicModelCatalogStatus({ url }).source).toBe('remote')
  vi.resetModules()
  const reloaded = await import('./modelCatalog')
  expect(reloaded.atomicModelCatalogSnapshot()).toEqual(production)
  expect(reloaded.atomicModelCatalogSnapshot({ url })).toEqual(dev)
})

it('revalidates a fresh disk snapshot once when the app reopens', async () => {
  const saved = atomicModelCatalogBaseline()
  await loadAtomicModelCatalog({ fetch: async () => Response.json(saved) })

  vi.resetModules()
  const reopened = await import('./modelCatalog')
  const latest = { ...saved, updated_at: '2026-12-09T12:52:41Z' }
  const request = vi.fn(async () => Response.json(latest))
  expect(reopened.atomicModelCatalogSnapshot().updated_at).toBe(saved.updated_at)
  const [first, concurrent] = await Promise.all([
    reopened.loadAtomicModelCatalog({ fetch: request }),
    reopened.loadAtomicModelCatalog({ fetch: request }),
  ])
  expect(first.updated_at).toBe(latest.updated_at)
  expect(concurrent).toBe(first)
  expect(await reopened.loadAtomicModelCatalog({ fetch: request })).toBe(first)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(
    ATOMIC_MODEL_CATALOG_URL,
    expect.objectContaining({ cache: 'no-cache' })
  )
})

it('keeps the previous snapshot when the app reopens offline', async () => {
  const saved = { ...atomicModelCatalogBaseline(), updated_at: '2026-12-08T10:00:00Z' }
  await loadAtomicModelCatalog({ fetch: async () => Response.json(saved) })
  vi.resetModules()
  const reopened = await import('./modelCatalog')
  const offline = vi.fn().mockRejectedValue(new Error('offline'))
  const catalog = await reopened.loadAtomicModelCatalog({ fetch: offline })
  expect(offline).toHaveBeenCalledTimes(1)
  expect(catalog.updated_at).toBe(saved.updated_at)
  expect(reopened.atomicModelCatalogStatus()).toMatchObject({
    source: 'cache',
    error: 'Error: offline',
  })
})

// The source is configured on the same module instance the loader below uses: a dynamic import
// after the test above reset the modules would configure a fresh copy the loader never sees.
it('keeps planners on the configured source without reusing it for explicit production requests', async () => {
  const dev = { ...atomicModelCatalogBaseline(), updated_at: '2026-10-01T00:00:00Z' }
  const production = atomicModelCatalogBaseline()
  try {
    configureAtomicModelCatalogSource('file:///tmp/selected-catalog.json')
    await loadAtomicModelCatalog({ fetch: async () => Response.json(dev) })
    expect(atomicModelCatalogSnapshot()).toEqual(dev)
    await loadAtomicModelCatalog({
      url: ATOMIC_MODEL_CATALOG_URL,
      fetch: async () => Response.json(production),
    })
    expect(atomicModelCatalogSnapshot()).toEqual(dev)
    configureAtomicModelCatalogSource()
    expect(atomicModelCatalogSnapshot()).toEqual(production)
  } finally {
    configureAtomicModelCatalogSource()
  }
})

it('rejects an old cache whose production key may contain a developer override', async () => {
  const unbound = { ...atomicModelCatalogBaseline(), updated_at: '2026-10-02T00:00:00Z' }
  localStorage.setItem(
    'atomic_unified_model_catalog_v1',
    JSON.stringify({ at: Date.now(), catalog: unbound })
  )
  const production = atomicModelCatalogBaseline()
  const request = vi.fn(async () => Response.json(production))
  expect(await loadAtomicModelCatalog({ fetch: request })).toEqual(production)
  expect(request).toHaveBeenCalledTimes(1)
})
