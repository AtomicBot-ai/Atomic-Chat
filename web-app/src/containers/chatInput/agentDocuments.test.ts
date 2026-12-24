import { expect, it, vi } from 'vitest'
import { maxAgentTextBytes } from '@/lib/pi/attachments'
import { readFileBytes } from '@/lib/readFileBytes'
import { readAgentDocuments } from './agentDocuments'

vi.mock('@/lib/readFileBytes', () => ({ readFileBytes: vi.fn() }))

const input = {
  name: 'notes.txt',
  type: 'document' as const,
  path: '/local/notes.txt',
}
const inline = (inlineContent: string) => ({
  type: 'document' as const,
  name: 'notes.md',
  inlineContent,
})

it('budgets UTF-8 bytes across documents and sends a snapshot without the local path', async () => {
  const bytes = new TextEncoder().encode('Notes\n')
  vi.mocked(readFileBytes).mockResolvedValueOnce({ bytes, size: bytes.length })
  const content = 'é'.repeat((maxAgentTextBytes - bytes.length) / 2)
  const files = await readAgentDocuments([inline(content), input])
  expect(readFileBytes).toHaveBeenCalledWith(input.path, {
    maxBytes: bytes.length,
  })
  expect(files[1]).toEqual({
    type: 'file',
    name: 'notes.txt',
    mediaType: 'text/plain',
    inlineContent: 'Notes\n',
    url: '',
  })
  await expect(
    readAgentDocuments([inline(content), inline('7 bytes')])
  ).rejects.toThrow()
})

it('rejects the entire batch if a document disappeared, contains NUL or has invalid UTF-8', async () => {
  vi.mocked(readFileBytes)
    .mockRejectedValueOnce(new Error('File moved'))
    .mockResolvedValueOnce({ bytes: new Uint8Array([0xff]), size: 1 })
  await expect(readAgentDocuments([inline('ok'), input])).rejects.toThrow(
    'File moved'
  )
  await expect(readAgentDocuments([input])).rejects.toThrow()
  await expect(readAgentDocuments([inline('a\0b')])).rejects.toThrow()
})
