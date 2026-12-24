import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { FileText, Trash2, UploadIcon } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { comparablePath } from '@/lib/agent-file-links'
import { useTauriDragDrop } from './chatInput/useTauriDragDrop'
import { toast } from 'sonner'
import { useServiceHub } from '@/hooks/useServiceHub'
import { createDocumentAttachment, type Attachment } from '@/types/attachment'
import { useAttachments } from '@/hooks/useAttachments'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useProjectUploads } from '@/stores/project-upload-store'
import { EMBEDDING_MODEL_ID } from '@/constants/models'
import { ExtensionTypeEnum, FileStat, VectorDBExtension } from '@janhq/core'
import { ExtensionManager } from '@/lib/extension'
import { formatAttachmentError } from '@/lib/attachmentProcessing'
import { IconLoader2, IconPaperclip } from '@/components/icons/tabler'
import { RemoveProjectFileDialog } from '@/containers/dialogs/RemoveProjectFileDialog'

function projectPathKey(path: string) {
  return IS_WINDOWS ? comparablePath(path).toLowerCase() : path
}

type ProjectFilesProps = {
  projectId: string
  lng: string
}

type ProjectFile = {
  id: string
  name?: string
  path?: string
  type?: string
  size?: number
  chunk_count: number
}

/** What the row, its action and the confirmation call the file. */
const displayNameOf = (file: ProjectFile): string =>
  file.name || file.path?.split(/[\\/]/).pop() || file.id

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let val = bytes
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024
    i++
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

const SUPPORTED_EXTENSIONS = [
  // Documents
  'pdf',
  'docx',
  'txt',
  'md',
  'csv',
  'xlsx',
  'xls',
  'ods',
  'pptx',
  'html',
  'htm',
  // JavaScript / TypeScript
  'js',
  'mjs',
  'cjs',
  'ts',
  'mts',
  'cts',
  'jsx',
  'tsx',
  // Python
  'py',
  'pyw',
  'pyi',
  // C / C++
  'c',
  'h',
  'cpp',
  'cc',
  'cxx',
  'hpp',
  'hh',
  // Systems languages
  'rs',
  'go',
  'swift',
  'zig',
  // JVM languages
  'java',
  'kt',
  'kts',
  'scala',
  'groovy',
  // Scripting languages
  'rb',
  'php',
  'lua',
  'pl',
  'r',
  'jl',
  // .NET
  'cs',
  'fs',
  'vb',
  // Shell
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  // Web
  'css',
  'scss',
  'sass',
  'less',
  'vue',
  'svelte',
  'astro',
  // Data / config formats
  'json',
  'jsonc',
  'yaml',
  'yml',
  'toml',
  'xml',
  'ini',
  'cfg',
  'conf',
  'env',
  // Query / markup
  'sql',
  'graphql',
  'gql',
  'tex',
  'rst',
  // Misc text
  'log',
  'diff',
  'patch',
]

const PROJECT_FILE_LOAD_RETRY_DELAYS_MS = [0, 120, 300] as const

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

const isUninitializedProjectDatabase = (error: unknown) =>
  /no such table:\s*files/i.test(formatAttachmentError(error))

async function getFilesFromPaths(paths: string[]): Promise<string[]> {
  const files: string[] = []
  const { fs } = await import('@janhq/core')

  for (const path of paths) {
    try {
      const stat: FileStat | undefined = await fs.fileStat(path)
      if (stat?.isDirectory) {
        // Recursively get files from directory
        const dirFiles = await getFilesFromDirectory(path, fs)
        files.push(...dirFiles)
      } else {
        files.push(path)
      }
    } catch (e) {
      console.warn(`Failed to get stat for ${path}:`, e)
      files.push(path)
    }
  }
  return files
}

async function getFilesFromDirectory(
  dirPath: string,
  fs: typeof import('@janhq/core').fs
): Promise<string[]> {
  const files: string[] = []
  try {
    const entries = await fs.readdirSync(dirPath)
    for (const entry of entries) {
      console.log('Reading entry:', entry)
      const stat = await fs.fileStat(entry)
      if (stat?.isDirectory) {
        const nestedFiles = await getFilesFromDirectory(entry, fs)
        files.push(...nestedFiles)
      } else if (!stat?.isDirectory) {
        const ext = entry.split('.').pop()?.toLowerCase()
        if (ext && SUPPORTED_EXTENSIONS.includes(ext)) {
          files.push(entry)
        }
      }
    }
  } catch (e) {
    console.warn(`Failed to read directory ${dirPath}:`, e)
  }
  return files
}

export default function ProjectFiles({ projectId, lng }: ProjectFilesProps) {
  const { t } = useTranslation(lng)
  const serviceHub = useServiceHub()
  const attachmentsEnabled = useAttachments((s) => s.enabled)
  const maxFileSizeMB = useAttachments((s) => s.maxFileSizeMB)

  const [files, setFiles] = useState<ProjectFile[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  // The file whose removal waits for the user's confirmation (AC-14): one
  // click on the row action used to drop the indexed copy at once.
  const [pendingRemoval, setPendingRemoval] = useState<ProjectFile | null>(null)
  // ATO — #289: ingesting a file downloads the embedding model on first use,
  // which takes a while. Two ingests of the same file derive the same download
  // task id, so the second one *supersedes* (cancels) the first — and with an
  // unreachable host in the way the pair never converged, which is what the
  // report describes as an endless spinner. `files` only lists what is already
  // indexed, so it cannot deduplicate an upload still in flight; the in-flight
  // paths can. They live in a store, not here, so the indicator and the list
  // refresh survive leaving the page mid-ingest (AC-09).
  const uploading = useProjectUploads(
    (s) => (s.inFlight[projectId]?.length ?? 0) > 0
  )
  const uploadRevision = useProjectUploads((s) => s.revision[projectId] ?? 0)
  // The first upload in an install downloads the embedding model before any
  // file is indexed. That download reports through the global download store
  // under the model id, so the Files section can say what it is waiting on
  // instead of spinning silently for minutes.
  const indexModelDownload = useDownloadStore(
    (s) => s.downloads[EMBEDDING_MODEL_ID]
  )

  const loadProjectFiles = useCallback(async () => {
    setLoading(true)
    if (!attachmentsEnabled) {
      setFiles([])
      setLoadError(null)
      setLoading(false)
      return
    }

    try {
      const ext = ExtensionManager.getInstance().get<VectorDBExtension>(
        ExtensionTypeEnum.VectorDB
      )
      if (ext?.listAttachmentsForProject) {
        let lastError: unknown
        for (const delay of PROJECT_FILE_LOAD_RETRY_DELAYS_MS) {
          if (delay) await wait(delay)
          try {
            const projectFiles = await ext.listAttachmentsForProject(projectId)
            setFiles(projectFiles)
            lastError = undefined
            break
          } catch (error) {
            lastError = error
          }
        }
        if (lastError) throw lastError
      } else {
        setFiles([])
      }
      setLoadError(null)
    } catch (error) {
      // Compatibility guard for an older packaged vector extension: its first
      // read creates an empty SQLite file but reports the absent pre-ingest
      // table as an error. The native plugin and current extension both return
      // [] now; keep this boundary tolerant so stale extension caches do too.
      if (isUninitializedProjectDatabase(error)) {
        setFiles([])
        setLoadError(null)
        return
      }
      // A listing that fails must not look like a project with no files:
      // the upload the user just made may well be in there.
      console.error('Failed to load project files:', error)
      setFiles([])
      setLoadError(formatAttachmentError(error))
    } finally {
      setLoading(false)
    }
  }, [attachmentsEnabled, projectId])

  // Also re-read when an ingest for this project settles — including one that
  // was started before the page was left and came back to.
  useEffect(() => {
    loadProjectFiles()
  }, [loadProjectFiles, uploadRevision])

  const processFilePaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return

      // Get files from paths (recursively for directories)
      const filePaths = await getFilesFromPaths(paths)

      const maxFileSizeBytes =
        typeof maxFileSizeMB === 'number' && maxFileSizeMB > 0
          ? maxFileSizeMB * 1024 * 1024
          : undefined

      const preparedAttachments: Attachment[] = []
      for (const p of filePaths) {
        const name = p.split(/[\\/]/).pop() || p
        const fileType = name.split('.').pop()?.toLowerCase()

        // Filter unsupported file types
        if (!fileType || !SUPPORTED_EXTENSIONS.includes(fileType)) {
          toast.warning(
            t('common:toast.unsupportedFileType.title') ??
              'Unsupported file type',
            {
              description: name,
            }
          )
          continue
        }

        let size: number | undefined = undefined
        try {
          const stat = await import('@janhq/core').then((m) => m.fs.fileStat(p))
          size = stat?.size ? Number(stat.size) : undefined
        } catch (e) {
          console.warn('Failed to read file size for', p, e)
        }

        if (maxFileSizeBytes !== undefined && size && size > maxFileSizeBytes) {
          toast.error(t('common:errors.fileTooLarge') ?? 'File too large', {
            description: t('common:errors.fileTooLargeDescription', {
              fileName: name,
              maxFileSizeMB,
            }),
          })
          continue
        }

        preparedAttachments.push(
          createDocumentAttachment({
            name,
            path: p,
            fileType,
            size,
          })
        )
      }

      // Filter duplicates: already indexed, or currently being ingested.
      const existingPaths = new Set([
        ...files.flatMap((f) => (f.path ? [projectPathKey(f.path)] : [])),
        ...(useProjectUploads.getState().inFlight[projectId] ?? []).map(
          projectPathKey
        ),
      ])
      const duplicates: string[] = []
      const newAttachments = preparedAttachments.filter((att) => {
        if (!att.path) return false
        const key = projectPathKey(att.path)
        if (existingPaths.has(key)) {
          duplicates.push(att.name)
          return false
        }
        existingPaths.add(key)
        return true
      })

      if (duplicates.length > 0) {
        toast.warning(
          t('common:toast.fileAlreadyExists.title') ?? 'File already attached',
          {
            description: duplicates.join(', '),
          }
        )
      }

      if (newAttachments.length === 0) return

      const ingestPaths = newAttachments.flatMap((att) =>
        att.path ? [att.path] : []
      )
      const { begin, finish } = useProjectUploads.getState()
      begin(projectId, ingestPaths)
      let indexed = false
      try {
        for (const att of newAttachments) {
          const result = await serviceHub
            .uploads()
            .ingestFileAttachmentForProject(projectId, att)
          if (!result.id) {
            throw new Error('Failed to ingest file')
          }
          indexed = true
        }
        toast.success(
          t('common:toast.fileUploaded.title') ?? 'File uploaded successfully'
        )
      } catch (error) {
        console.error('Failed to upload file:', error)
        toast.error(
          t('common:toast.uploadFailed.title') ?? 'Failed to upload file',
          {
            description: formatAttachmentError(error),
            duration: 30000,
          }
        )
      } finally {
        // Settling bumps the project's revision when a file was indexed, and
        // whichever Files section is mounted for it then re-reads the list.
        finish(projectId, ingestPaths, indexed)
      }
    },
    [files, maxFileSizeMB, projectId, serviceHub, t]
  )

  const pickerOpen = useRef(false)
  const handleUpload = async () => {
    // The toolbar and dropzone share a picker and an ingest lock (#289).
    if (uploading || pickerOpen.current) return

    if (!attachmentsEnabled) {
      toast.info(
        t('common:toast.attachmentsDisabledInfo.title') ??
          'Attachments are disabled in Settings'
      )
      return
    }

    pickerOpen.current = true
    try {
      const selection = await serviceHub.dialog().open({
        multiple: true,
        directory: false,
        filters: [
          {
            name: 'Documents & Code',
            extensions: SUPPORTED_EXTENSIONS,
          },
          {
            name: 'All Files',
            extensions: ['*'],
          },
        ],
      })
      if (!selection) return
      const paths = Array.isArray(selection) ? selection : [selection]
      await processFilePaths(paths)
    } catch (error) {
      console.error('Failed to open file dialog:', error)
      toast.error(
        t('common:toast.uploadFailed.title') ?? 'Failed to upload file',
        {
          description: formatAttachmentError(error),
        }
      )
    } finally {
      pickerOpen.current = false
    }
  }

  const dropZone = useRef<HTMLDivElement>(null)
  useTauriDragDrop({
    enabled: attachmentsEnabled,
    target: dropZone,
    onDragOver: () => {
      if (!uploading) setIsDragging(true)
    },
    onDragLeave: () => setIsDragging(false),
    onDrop: (paths) => {
      if (!uploading) void processFilePaths(paths)
    },
  })

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    if (!uploading) setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (
      e.relatedTarget instanceof Node &&
      e.currentTarget.contains(e.relatedTarget)
    )
      return
    setIsDragging(false)
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)

    if (uploading) return

    if (!attachmentsEnabled) {
      toast.info(
        t('common:toast.attachmentsDisabledInfo.title') ??
          'Attachments are disabled in Settings'
      )
      return
    }

    // Get file paths from the drop event (Tauri provides paths directly)
    const paths: string[] = []
    const items = e.dataTransfer.items
    if (items) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === 'file') {
          const file = item.getAsFile()
          if (file && 'path' in file && typeof file.path === 'string') {
            paths.push(file.path)
          }
        }
      }
    }

    if (paths.length === 0) {
      // Fallback for web: check dataTransfer.files
      const dtFiles = e.dataTransfer.files
      for (let i = 0; i < dtFiles.length; i++) {
        const file = dtFiles[i]
        if ('path' in file && typeof file.path === 'string') {
          paths.push(file.path)
        }
      }
    }

    if (paths.length > 0) {
      await processFilePaths(paths)
    } else if (e.dataTransfer.files.length > 0) {
      toast.info(t('common:projects.dropUsePicker'))
    }
  }

  const handleDeleteFile = async (file: ProjectFile) => {
    try {
      const ext = ExtensionManager.getInstance().get<VectorDBExtension>(
        ExtensionTypeEnum.VectorDB
      )
      if (ext?.deleteFileForProject) {
        await ext.deleteFileForProject(projectId, file.id)
        toast.success(
          t('common:toast.fileDeleted.title') ?? 'File deleted successfully',
          {
            description: t('common:toast.fileDeleted.description', {
              fileName: displayNameOf(file),
            }),
          }
        )
        await loadProjectFiles()
      }
    } catch (error) {
      console.error('Failed to delete file:', error)
      toast.error(
        t('common:toast.deleteFailed.title') ?? 'Failed to delete file',
        {
          description: formatAttachmentError(error),
        }
      )
    }
  }

  const isEmpty = !loading && !loadError && files.length === 0
  // Progress is a 0..1 ratio like every other download consumer renders it.
  // A download without a content-length reports a non-finite ratio, and no
  // percentage beats a wrong one.
  const indexModelPercent =
    indexModelDownload && Number.isFinite(indexModelDownload.progress)
      ? Math.round(Math.min(100, indexModelDownload.progress * 100))
      : null
  // The download reports through the global store under the model id; the
  // "Indexing…" button and the dropzone hint cover the rest of the wait.
  const uploadStatus =
    uploading && indexModelDownload
      ? indexModelPercent !== null
        ? `${t('common:projects.preparingIndexModel')} ${indexModelPercent}%`
        : t('common:projects.preparingIndexModel')
      : ''

  return (
    <section className="min-w-0 rounded-2xl bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{t('common:projects.files')}</h2>
        <Button
          variant="ghost"
          className="shrink-0 bg-foreground/5 hover:bg-foreground/10"
          size="sm"
          onClick={handleUpload}
          disabled={uploading}
        >
          {uploading ? (
            <IconLoader2 className="size-4 animate-spin" />
          ) : (
            <UploadIcon className="size-4" />
          )}
          {/* The first upload in a fresh install also downloads the embedding
              model, which is by far the longest part; a bare spinner labelled
              "Upload" gave no hint that anything was happening (#289). */}
          <span>
            {uploading
              ? t('common:projects.uploading')
              : t('common:projects.upload')}
          </span>
        </Button>
      </div>

      {/* Always mounted: a live region announces changes to an element that
          is already in the tree, not one inserted with its text. */}
      <p
        role="status"
        className={cn('text-xs text-muted-foreground', uploading && 'mb-3')}
      >
        {uploadStatus}
      </p>

      {loading ? (
        <div className="flex items-center justify-center py-8">
          <IconLoader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-2 py-6 px-4 rounded-lg border border-dashed border-destructive/40 bg-destructive/5"
        >
          <p className="text-sm text-muted-foreground text-center">
            {t('common:projects.filesLoadFailed')}: {loadError}
          </p>
          <Button variant="outline" size="sm" onClick={loadProjectFiles}>
            {t('common:retry')}
          </Button>
        </div>
      ) : (
        <div
          className={cn(
            'space-y-1.5 rounded-xl transition-colors',
            isDragging && 'bg-primary/10'
          )}
          ref={dropZone}
          data-native-drop-target=""
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {files.map((file) => (
            <div
              key={file.id}
              className={cn(
                'flex items-center gap-2 p-2 rounded-lg',
                'bg-foreground/5',
                'group hover:bg-foreground/8 transition-colors'
              )}
            >
              <div className="shrink-0">
                <IconPaperclip className="size-5 text-muted-foreground" />
              </div>
              <div className="flex-1 min-w-0">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <p className="text-sm font-medium truncate">
                      {displayNameOf(file)}
                    </p>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p className="text-xs">{displayNameOf(file)}</p>
                  </TooltipContent>
                </Tooltip>
                <p className="text-xs text-muted-foreground">
                  {[
                    formatBytes(file.size),
                    file.chunk_count > 0 &&
                      t('common:files.chunksCount', {
                        count: file.chunk_count,
                      }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    // Shown on hover, and whenever it has keyboard focus.
                    className="transition-opacity pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={t('common:files.removeFromProject', {
                      fileName: displayNameOf(file),
                    })}
                    onClick={() => setPendingRemoval(file)}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="text-xs">
                    {t('common:files.removeFromProject', {
                      fileName: displayNameOf(file),
                    })}
                  </p>
                </TooltipContent>
              </Tooltip>
            </div>
          ))}

          <button
            type="button"
            className={cn(
              'flex w-full flex-col items-center justify-center gap-2 rounded-lg px-4 py-4 text-center text-sm text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring',
              isEmpty && 'min-h-28',
              isDragging && 'bg-primary/10 text-foreground',
              uploading
                ? 'cursor-default opacity-60'
                : 'cursor-pointer hover:bg-foreground/8'
            )}
            aria-disabled={uploading}
            disabled={uploading}
            onClick={handleUpload}
          >
            <FileText className="size-6" aria-hidden />
            <span>
              {uploading
                ? t('common:projects.uploadingHint')
                : t('common:projects.filesDescription')}
            </span>
          </button>
        </div>
      )}

      <RemoveProjectFileDialog
        fileName={pendingRemoval ? displayNameOf(pendingRemoval) : null}
        onOpenChange={(open) => {
          if (!open) setPendingRemoval(null)
        }}
        onConfirm={() => {
          const file = pendingRemoval
          setPendingRemoval(null)
          if (file) void handleDeleteFile(file)
        }}
      />
    </section>
  )
}
