import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { fs } from '@janhq/core'
import {
  IconExternalLink,
  IconFileOff,
  IconFolderOpen,
  IconLoader2,
} from '@/components/icons/tabler'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  attachmentPreviewExtension,
  attachmentPreviewMediaType,
  classifyAttachmentPreview,
  type AttachmentPreviewKind,
} from '@/lib/attachment-preview'
import { isPlatformTauri } from '@/lib/platform/utils'
import { readFileBytes, readFileHead } from '@/lib/readFileBytes'
import {
  MAX_BLOB_CLIP_BYTES,
  webviewReadsAssetMedia,
} from '@/lib/video/webview-playback'
import { cn, formatBytes } from '@/lib/utils'
import {
  statAgentWorkspaceFile,
  readAgentWorkspaceText,
} from '@/services/agent/tauri'
import type { WorkspaceFilePreviewTab } from '@/stores/workspace-preview-store'
import { TextPreview } from './filePreview/TextPreview'
import type { FilePackage } from './filePreview/data'
import { AudioPlayer } from './AudioPlayer'
import { HtmlArtifact } from './HtmlArtifact'

/** What the dialog previews: a file on disk, or bytes already in memory. */
export type AttachmentPreviewSource = {
  name: string
  workspace?: Pick<
    WorkspaceFilePreviewTab,
    'rootId' | 'rootPath' | 'relativePath'
  >
  /** Absolute path of a local file (documents, video). */
  path?: string
  /** A `data:` or `blob:` URL the app already holds (images, audio). */
  url?: string
  mimeType?: string
  fileType?: string
  size?: number
  /** Text already extracted when the document was attached. */
  inlineContent?: string
}

/** How much of a text file the dialog reads and shows. */
export const TEXT_PREVIEW_MAX_BYTES = 512 * 1024

/** Kinds read as text, either from disk or through the document parser. */
const TEXT_KINDS: ReadonlySet<AttachmentPreviewKind> = new Set([
  'text',
  'markdown',
  'html',
  'extracted',
])

/** Kinds that fill a fixed-height frame rather than sizing to content. */
const FRAMED_KINDS: ReadonlySet<AttachmentPreviewKind> = new Set([
  'pdf',
  'package',
  'mesh',
  ...TEXT_KINDS,
])

type LoadState =
  | { status: 'loading' }
  | {
      status: 'ready'
      content?: ReactNode
      src?: string
      text?: string
      truncated?: boolean
    }
  | { status: 'missing' }
  | { status: 'failed' }

function Notice({
  children,
  action,
}: {
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground">
      <IconFileOff className="size-8" />
      <p className="max-w-sm text-sm break-words">{children}</p>
      {action}
    </div>
  )
}

async function previewPath(source: AttachmentPreviewSource) {
  return source.workspace
    ? (await statAgentWorkspaceFile(source.workspace)).absolutePath
    : source.path
}

function OpenPreviewButton({
  source,
  variant = 'outline',
  compact = false,
}: {
  compact?: boolean
  source: AttachmentPreviewSource
  variant?: 'outline' | 'ghost'
}) {
  const { t } = useTranslation('chat')
  const serviceHub = useServiceHub()
  if (!(source.workspace || source.path) || !isPlatformTauri()) return null
  const open = async () => {
    try {
      const path = await previewPath(source)
      if (path) await serviceHub.opener().openPath(path)
    } catch (error) {
      console.error('Failed to open attachment:', error)
    }
  }
  return (
    <Button
      variant={variant}
      size={compact ? 'icon-sm' : 'sm'}
      onClick={open}
      aria-label={t('attachmentPreview.open')}
      title={t('attachmentPreview.open')}
    >
      <IconExternalLink className="size-4" />
      {!compact && t('attachmentPreview.open')}
    </Button>
  )
}

function useAttachmentContent(
  source: AttachmentPreviewSource,
  kind: AttachmentPreviewKind,
  mediaType: string | undefined
): LoadState {
  const serviceHub = useServiceHub()
  const [state, setState] = useState<LoadState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    let blobUrl: string | undefined
    const settle = (next: LoadState) => {
      if (!cancelled) setState(next)
    }

    const load = async () => {
      const { url, inlineContent, fileType, workspace } = source
      if (kind === 'unsupported') return settle({ status: 'ready' })
      if (url) return settle({ status: 'ready', src: url })
      if (workspace && kind !== 'extracted' && TEXT_KINDS.has(kind)) {
        const { content, truncated } = await readAgentWorkspaceText(workspace)
        return settle({ status: 'ready', text: content, truncated })
      }
      const path = await previewPath(source)
      if (cancelled) return
      if (!path || (!workspace && !isPlatformTauri())) {
        return inlineContent !== undefined
          ? settle({ status: 'ready', text: inlineContent })
          : settle({ status: 'failed' })
      }

      if (!workspace) {
        const stat = await fs.fileStat(path).catch(() => undefined)
        if (!stat || stat.isDirectory) return settle({ status: 'missing' })
      }

      const ext = attachmentPreviewExtension(source.name, fileType)
      if (kind === 'mesh') {
        const { bytes } = await readFileBytes(path, {
          maxBytes: 16 * 1024 * 1024,
        })
        if (cancelled) return
        const [{ Mesh }, { geometry }] = await Promise.all([
          import('./filePreview/Mesh'),
          import('./filePreview/geometry'),
        ])
        if (cancelled) return
        return settle({
          status: 'ready',
          content: <Mesh vertices={geometry(bytes, ext)} />,
        })
      }
      if (kind === 'package' || kind === 'extracted') {
        const core = serviceHub.core()
        let data: FilePackage | undefined
        try {
          data = await core.invoke?.<FilePackage>('preview_package', { path })
        } catch {
          // A rejected package may exceed the decompression or cell limits.
          // Reuse cached text only, never re-open it with an unbounded reader.
          if (!inlineContent) return settle({ status: 'failed' })
        }
        if (cancelled) return
        if (data) {
          const { previewPackage } = await import('./filePreview/Documents')
          if (cancelled) return
          try {
            const content = previewPackage(data, ext)
            if (content) return settle({ status: 'ready', content })
          } catch {
            // Use the existing text extractor for unsupported document markup.
          }
        }
        if (kind === 'package') return settle({ status: 'failed' })
      }
      if (kind === 'extracted') {
        const text =
          inlineContent ||
          (await serviceHub.rag().parseDocument?.(path, ext)) ||
          ''
        return settle({
          status: 'ready',
          text: text.slice(0, TEXT_PREVIEW_MAX_BYTES),
          truncated: text.length > TEXT_PREVIEW_MAX_BYTES,
        })
      }
      if (TEXT_KINDS.has(kind)) {
        const head = await readFileHead(path, TEXT_PREVIEW_MAX_BYTES)
        return settle({
          status: 'ready',
          text: new TextDecoder().decode(head.bytes),
          truncated: head.truncated,
        })
      }
      // WebKitGTK's player cannot read the asset protocol (see
      // `webview-playback.ts`), so media is handed over as a blob there.
      if ((kind === 'audio' || kind === 'video') && !webviewReadsAssetMedia()) {
        const { bytes } = await readFileBytes(path, {
          maxBytes: MAX_BLOB_CLIP_BYTES,
        })
        if (cancelled) return
        blobUrl = URL.createObjectURL(new Blob([bytes], { type: mediaType }))
        return settle({ status: 'ready', src: blobUrl })
      }
      return settle({ status: 'ready', src: convertFileSrc(path) })
    }

    load().catch((error) => {
      console.error('Failed to preview attachment:', error)
      settle({ status: 'failed' })
    })
    return () => {
      cancelled = true
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [kind, mediaType, serviceHub, source])

  return state
}

export function AttachmentPreviewBody({
  source,
  kind,
  docked = false,
}: {
  source: AttachmentPreviewSource
  kind: AttachmentPreviewKind
  docked?: boolean
}) {
  const { t } = useTranslation('chat')
  const mediaType = attachmentPreviewMediaType(
    source.name,
    source.fileType,
    source.mimeType
  )
  const state = useAttachmentContent(source, kind, mediaType)
  // The webview can refuse a codec inside a container it otherwise supports
  // (e.g. HEVC in .mp4), so playback failures are kept apart from read errors.
  const openAction = <OpenPreviewButton source={source} />
  const [unplayable, setUnplayable] = useState(false)

  if (kind === 'unsupported') {
    return (
      <Notice action={openAction}>{t('attachmentPreview.unsupported')}</Notice>
    )
  }
  if (state.status === 'loading') {
    return (
      <div className="flex h-full min-h-48 items-center justify-center">
        <IconLoader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    )
  }
  if (state.status === 'missing') {
    return (
      <Notice>{t('attachmentPreview.missing', { path: source.path })}</Notice>
    )
  }
  if (state.status === 'failed') {
    return <Notice action={openAction}>{t('attachmentPreview.failed')}</Notice>
  }

  if (state.content) {
    if (
      kind === 'mesh' ||
      (kind === 'package' &&
        !/\.epub$/i.test(source.workspace?.relativePath ?? source.name))
    )
      return state.content
    return (
      <div className="flex h-full flex-col">
        <div className="shrink-0 border-b bg-muted/50 px-4 py-1.5 text-xs text-muted-foreground">
          {t('attachmentPreview.simplified')}
        </div>
        <div className="min-h-0 flex-1">{state.content}</div>
      </div>
    )
  }
  const { src, text, truncated } = state

  if (kind === 'image' && src) {
    return (
      <div className="flex h-full items-center justify-center overflow-auto bg-muted/20 p-4">
        <img
          src={src}
          alt={source.name}
          className={cn(
            'max-w-full rounded-md object-contain',
            docked ? 'max-h-full' : 'max-h-[70vh]'
          )}
        />
      </div>
    )
  }
  if (kind === 'video' && src) {
    // WebKitGTK answers from the GStreamer registry without building a
    // pipeline; mounting a clip it cannot demux can hang the web process.
    const refused =
      IS_LINUX &&
      Boolean(mediaType) &&
      document.createElement('video').canPlayType(mediaType!) === ''
    if (unplayable || refused) {
      return (
        <Notice action={openAction}>{t('attachmentPreview.unplayable')}</Notice>
      )
    }
    return (
      <div className="flex h-full items-center justify-center bg-black/90 p-4">
        <video
          src={src}
          controls
          autoPlay={!docked && !source.workspace}
          playsInline
          preload="metadata"
          className={cn(
            'max-w-full rounded-md',
            docked ? 'max-h-full' : 'max-h-[70vh]'
          )}
          onError={() => setUnplayable(true)}
        />
      </div>
    )
  }
  if (kind === 'audio' && src) {
    // AudioPlayer renders its own decode-failure fallback.
    return (
      <div className="flex h-full items-center justify-center p-6">
        <AudioPlayer
          src={src}
          mediaType={mediaType ?? 'audio/mpeg'}
          filename={source.name}
          className="w-full max-w-md"
        />
      </div>
    )
  }
  if (kind === 'pdf' && src) {
    return (
      <iframe
        src={src}
        title={source.name}
        className="h-full w-full border-0 bg-white"
      />
    )
  }
  if (text !== undefined) {
    if (kind === 'extracted' && !text.trim()) {
      return (
        <Notice action={openAction}>{t('attachmentPreview.noText')}</Notice>
      )
    }
    return (
      <div className="flex h-full min-h-0 flex-col">
        {(kind === 'extracted' || truncated) && (
          <div className="shrink-0 border-b bg-muted/50 px-4 py-1.5 text-xs text-muted-foreground">
            {kind === 'extracted' && <p>{t('attachmentPreview.extracted')}</p>}
            {truncated && (
              <p>
                {t('attachmentPreview.truncated', {
                  size: formatBytes(TEXT_PREVIEW_MAX_BYTES),
                })}
              </p>
            )}
          </div>
        )}
        {kind === 'html' ? (
          <HtmlArtifact code={text} fill className="min-h-0 flex-1" />
        ) : (
          <TextPreview
            text={text}
            ext={
              kind === 'extracted'
                ? 'txt'
                : attachmentPreviewExtension(source.name, source.fileType) ||
                  source.name.toLowerCase()
            }
            markdown={kind === 'markdown'}
            truncated={truncated}
          />
        )}
      </div>
    )
  }
  return <Notice action={openAction}>{t('attachmentPreview.failed')}</Notice>
}

export function AttachmentPreviewActions({
  source,
  compact,
}: {
  compact?: boolean
  source: AttachmentPreviewSource
}) {
  const { t } = useTranslation('chat')
  const serviceHub = useServiceHub()
  if (!(source.path || source.workspace) || !isPlatformTauri()) return null
  const revealFile = async () => {
    try {
      const resolved = await previewPath(source)
      if (resolved) await serviceHub.opener().revealItemInDir(resolved)
    } catch (error) {
      console.error('Failed to reveal attachment:', error)
    }
  }
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={revealFile}
        aria-label={t('attachmentPreview.showInFolder')}
        title={t('attachmentPreview.showInFolder')}
      >
        <IconFolderOpen className="size-4" />
      </Button>
      <OpenPreviewButton source={source} variant="ghost" compact={compact} />
    </div>
  )
}

type AttachmentPreviewDialogProps = {
  source: AttachmentPreviewSource | null
  onClose: () => void
}

/**
 * Preview of a chat attachment — in the composer or in a sent message — with
 * the file's own app one click away.
 */
export function AttachmentPreviewDialog({
  source,
  onClose,
}: AttachmentPreviewDialogProps) {
  const kind = useMemo(
    () =>
      source
        ? classifyAttachmentPreview(
            source.name,
            source.fileType,
            source.mimeType
          )
        : 'unsupported',
    [source]
  )

  const ext = source
    ? attachmentPreviewExtension(source.name, source.fileType).toUpperCase()
    : ''
  const meta = [ext, formatBytes(source?.size)].filter(Boolean).join(' · ')

  return (
    <Dialog open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl lg:max-w-4xl xl:max-w-4xl',
          FRAMED_KINDS.has(kind) && 'h-[85vh]'
        )}
      >
        <div className="flex shrink-0 items-center gap-3 border-b py-3 pr-12 pl-5">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base" title={source?.name}>
              {source?.name}
            </DialogTitle>
            {meta && (
              <DialogDescription className="truncate text-xs">
                {meta}
              </DialogDescription>
            )}
          </div>
          {source && <AttachmentPreviewActions source={source} />}
        </div>
        <div className="min-h-0 flex-1">
          {source && (
            <AttachmentPreviewBody
              key={`${source.path ?? source.url ?? ''}:${source.name}`}
              source={source}
              kind={kind}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
