import { useState, type ReactNode } from 'react'
import { File, Folder } from 'lucide-react'
import { formatBytes } from '@/lib/utils'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Pager } from './Table'
import type { FilePackage } from './data'
type Directory = { folders: Map<string, Directory>; files: [string, number][] }
function directory(): Directory {
  return { folders: new Map(), files: [] }
}

function FolderTree({ dir }: { dir: Directory }) {
  return (
    <>
      {[...dir.folders].map(([name, child]) => (
        <details key={name}>
          <summary className="cursor-pointer py-1">
            <Folder className="mr-2 inline size-4 text-muted-foreground" />
            {name}
          </summary>
          <div className="ml-2 border-l pl-3">
            <FolderTree dir={child} />
          </div>
        </details>
      ))}
      {dir.files.map(([name, size], i) => (
        <div key={i} className="flex items-center gap-2 py-1.5">
          <File className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">{name}</span>
          <span className="shrink-0 text-muted-foreground">
            {formatBytes(size)}
          </span>
        </div>
      ))}
    </>
  )
}

export function Archive({ entries }: { entries: FilePackage['entries'] }) {
  const root = directory()
  for (const [path, size] of entries) {
    const parts = path.split(/[\\/]/)
    if (parts.length > 64) {
      root.files.push([path, size])
      continue
    }
    const file = parts.pop()
    let node = root
    for (const name of parts.filter((p) => p && p !== '.')) {
      if (!node.folders.has(name)) node.folders.set(name, directory())
      node = node.folders.get(name)!
    }
    if (file) node.files.push([file, size])
  }
  return (
    <div className="h-full overflow-auto p-4 text-sm wrap-anywhere select-text">
      {entries.length ? <FolderTree dir={root} /> : '∅'}
    </div>
  )
}

export function Pages({
  paths,
  render,
}: {
  paths: string[]
  render: (path: string) => ReactNode
}) {
  const [page, setPage] = useState(0)
  const { t } = useTranslation('chat')
  let content
  try {
    content = render(paths[page])
  } catch {
    content = null
  }
  return (
    <div className="flex h-full flex-col">
      <Pager page={page} count={paths.length} onPage={setPage}>
        <span className="truncate text-muted-foreground">
          {paths[page]?.split('/').pop()}
        </span>
      </Pager>
      <div key={page} className="min-h-0 flex-1 overflow-auto select-text">
        {content ?? <p className="p-4">{t('attachmentPreview.failed')}</p>}
      </div>
    </div>
  )
}
