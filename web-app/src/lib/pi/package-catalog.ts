export type CatalogPackage = {
  name: string
  version: string
  description: string
  downloads: number
}
export type PackageIndex = {
  schemaVersion: 1
  generatedAt: string
  packages: CatalogPackage[]
}

const url =
  'https://raw.githubusercontent.com/AtomicBot-ai/atomic-chat-conf/main/app/pi-packages.json'
const cacheKey = 'atomic-pi-package-catalog-v1'
export const catalogLifetime = 24 * 60 * 60 * 1000

export function validIndex(value: unknown): value is PackageIndex {
  const index = value as Partial<PackageIndex> | null
  return (
    index?.schemaVersion === 1 &&
    Number.isFinite(Date.parse(index.generatedAt ?? '')) &&
    Array.isArray(index.packages) &&
    index.packages.length > 0 &&
    index.packages.every(
      (p) =>
        p &&
        typeof p.name === 'string' &&
        typeof p.version === 'string' &&
        typeof p.description === 'string' &&
        Number.isSafeInteger(p.downloads) &&
        p.downloads >= 0
    )
  )
}

export function cachedCatalog(): {
  index: PackageIndex
  fetchedAt: number
} | null {
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) ?? 'null')
    return cached &&
      validIndex(cached.index) &&
      Number.isFinite(cached.fetchedAt)
      ? cached
      : null
  } catch {
    return null
  }
}

export async function fetchCatalog(signal: AbortSignal) {
  let response = await fetch(url, { signal })
  // Release branches can use the first published snapshot before the
  // daily workflow reaches the configuration repository's default branch.
  if (response.status === 404)
    response = await fetch(
      url.replace('/main/', '/89be4fe44def69838ab58ada46c461e12c5e502d/'),
      { signal }
    )
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const index: unknown = await response.json()
  if (!validIndex(index)) throw new Error('Invalid Pi package catalog')
  try {
    localStorage.setItem(
      cacheKey,
      JSON.stringify({ index, fetchedAt: Date.now() })
    )
  } catch {
    /* The index is still usable in memory. */
  }
  return index
}

export function searchPackages(
  packages: CatalogPackage[],
  query: string,
  all: boolean
) {
  const text = query.trim().toLowerCase()
  const matches = text
    ? packages.filter(
        (p) =>
          p.name.toLowerCase().includes(text) ||
          p.description.toLowerCase().includes(text)
      )
    : packages
  const sorted = [...matches].sort(
    (a, b) =>
      Number(b.name === text) - Number(a.name === text) ||
      b.downloads - a.downloads ||
      a.name.localeCompare(b.name)
  )
  return text || all ? sorted : sorted.slice(0, 8)
}

export const resourceTypes = [
  'extensions',
  'skills',
  'prompts',
  'themes',
] as const
const npmSource =
  /^(?:npm:)?((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@(latest|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?))?$/

export function readPackageConfig(text: string) {
  const sources: unknown = JSON.parse(text)?.packages
  if (!Array.isArray(sources) || !sources.length) throw new Error('packages')
  const seen = new Set<string>()
  return sources.map((source: unknown) => {
    const match = typeof source === 'string' && npmSource.exec(source.trim())
    if (!match || seen.has(match[1])) throw new Error('packages')
    seen.add(match[1])
    return {
      source: String(source),
      name: match[1],
      version: match[2] ?? 'latest',
    }
  })
}

export async function npmManifest(
  name: string,
  version: string,
  signal?: AbortSignal
) {
  const res = await fetch(
    'https://registry.npmjs.org/' +
      encodeURIComponent(name) +
      '/' +
      encodeURIComponent(version),
    { signal }
  )
  if (!res.ok) throw new Error(name + ' (HTTP ' + res.status + ')')
  const manifest = await res.json()
  const declared = resourceTypes.some((k) => Array.isArray(manifest.pi?.[k]))
  if (
    manifest.name !== name ||
    typeof manifest.version !== 'string' ||
    (version !== 'latest' && manifest.version !== version) ||
    !(
      declared ||
      (Array.isArray(manifest.keywords) &&
        manifest.keywords.includes('pi-package'))
    )
  ) {
    throw new Error('Invalid Pi package manifest: ' + name)
  }
  return {
    name,
    version: manifest.version as string,
    publisher:
      typeof manifest._npmUser?.name === 'string'
        ? manifest._npmUser.name
        : undefined,
    resources: resourceTypes.flatMap((kind) =>
      Array.isArray(manifest.pi?.[kind])
        ? (manifest.pi[kind] as unknown[]).filter(
            (path): path is string => typeof path === 'string'
          )
        : []
    ),
    kinds: declared
      ? resourceTypes.filter((k) => manifest.pi?.[k]?.length)
      : null,
  }
}

export async function packageManifest(p: CatalogPackage, signal: AbortSignal) {
  return npmManifest(p.name, p.version, signal)
}
