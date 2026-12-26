import type { InitialMessageFile } from '@/hooks/useInitialMessage'
import type { Attachment } from '@/types/attachment'

export const agentTextExtensions = [
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
]
export const maxAgentTextBytes = 512 * 1024

export function isAgentText(file: Attachment) {
  return (
    file.type === 'document' &&
    agentTextExtensions.includes(
      file.name.split('.').pop()?.toLowerCase() ?? ''
    ) &&
    Boolean(file.path || file.inlineContent !== undefined)
  )
}

type Document = { name: string; inlineContent: string }
type Attachments = { documents: Document[]; images: string[] }

// Pi transports text and images only. Keep the question first for slash
// commands and serialize snapshots without granting access to native paths.
const marker = '\n\n<atomic_attachments>\n'
const end = '\n</atomic_attachments>'

export function attachmentSnapshots(files?: InitialMessageFile[]) {
  if (!files?.length) return
  const attachments: Attachments = { documents: [], images: [] }
  for (const { name, inlineContent } of files) {
    if (inlineContent === undefined) attachments.images.push(name)
    else attachments.documents.push({ name, inlineContent })
  }
  return attachments
}

export function promptWithFiles(text: string, files?: InitialMessageFile[]) {
  const attachments = attachmentSnapshots(files)
  return attachments ? text + marker + JSON.stringify(attachments) + end : text
}

export function readPromptFiles(text: string) {
  const offset = text.lastIndexOf(marker)
  if (offset < 0 || !text.endsWith(end)) return
  try {
    const attachments = piAttachments({
      piAttachments: JSON.parse(
        text.slice(offset + marker.length, -end.length)
      ),
    })
    if (!attachments) return
    return { text: text.slice(0, offset), attachments }
  } catch {
    return
  }
}

export function piAttachments(value: unknown): Attachments | undefined {
  const files = (value as { piAttachments?: Attachments } | undefined)
    ?.piAttachments
  if (
    Array.isArray(files?.documents) &&
    Array.isArray(files.images) &&
    files.images.every((name) => typeof name === 'string') &&
    files.documents.every(
      (doc) =>
        typeof doc?.name === 'string' && typeof doc.inlineContent === 'string'
    )
  )
    return files
}
