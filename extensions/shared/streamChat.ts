import type { chatCompletionChunk } from '@janhq/core'

export async function* streamChat(
  response: Response
): AsyncIterable<chatCompletionChunk> {
  if (!response.body) throw new Error('The chat response has no stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()

      const lines = (buffer + decoder.decode(value, { stream: !done })).split(
        '\n'
      )
      buffer = done ? '' : (lines.pop() ?? '')
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return
        if (data) yield JSON.parse(data) as chatCompletionChunk
      }
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
