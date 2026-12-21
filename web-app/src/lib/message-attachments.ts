import type { AttachmentPreviewSource } from '@/containers/AttachmentPreviewDialog'

// The prompt only contains display names. Resolve the actual attachments
// from the metadata written at send time, including metadata-only videos.
export function messageAttachments(value: unknown) {
  const sources: AttachmentPreviewSource[] = []
  const metadata = (value ?? {}) as {
    file_attachments?: unknown
    inline_file_contents?: unknown
  }
  const inlineContents = new Map<string, string>()
  if (Array.isArray(metadata.inline_file_contents)) {
    for (const entry of metadata.inline_file_contents) {
      if (
        typeof entry?.name === 'string' &&
        typeof entry?.content === 'string'
      ) {
        inlineContents.set(entry.name, entry.content)
      }
    }
  }
  if (Array.isArray(metadata.file_attachments)) {
    for (const entry of metadata.file_attachments) {
      if (typeof entry?.name !== 'string' || typeof entry?.path !== 'string') {
        continue
      }
      const isVideo = entry.kind === 'video'
      sources.push({
        name: entry.name,
        path: entry.path,
        fileType:
          typeof entry.fileType === 'string' ? entry.fileType : undefined,
        mimeType:
          typeof entry.mediaType === 'string' ? entry.mediaType : undefined,
        size: typeof entry.size === 'number' ? entry.size : undefined,
        // A video's inline entry is the note the model got, not its text.
        inlineContent: isVideo ? undefined : inlineContents.get(entry.name),
      })
    }
  }
  return sources
}
