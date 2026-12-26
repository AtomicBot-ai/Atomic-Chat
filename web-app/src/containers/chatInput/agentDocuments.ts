import type { InitialMessageFile } from '@/hooks/useInitialMessage'
import { isAgentText, maxAgentTextBytes } from '@/lib/pi/attachments'
import { readFileBytes } from '@/lib/readFileBytes'
import type { Attachment } from '@/types/attachment'

export async function readAgentDocuments(attachments: Attachment[]) {
  const files: InitialMessageFile[] = []
  let remaining = maxAgentTextBytes
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (const att of attachments.filter(isAgentText)) {
    const bytes = att.path
      ? (await readFileBytes(att.path, { maxBytes: remaining })).bytes
      : new TextEncoder().encode(att.inlineContent)
    remaining -= bytes.length
    if (remaining < 0 || bytes.includes(0))
      throw new Error('Invalid text attachment')
    files.push({
      name: att.name,
      mediaType: 'text/plain',
      type: 'file',
      url: '',
      inlineContent: decoder.decode(bytes),
    })
  }
  return files
}
