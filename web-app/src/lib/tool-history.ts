import { isToolOrDynamicToolUIPart, type UIMessage } from 'ai'

const OMITTED = '\n[… omitted to fit the context window …]\n'

function excerpt(text: string, limit: number): string {
  if (text.length <= limit) return text
  const keep = Math.floor((limit - OMITTED.length) / 2)
  return text.slice(0, keep) + OMITTED + text.slice(-keep)
}

/** Keep argument names and short values (paths, language, etc.) where possible. */
function shortenInput(input: unknown, limit: number): unknown {
  const json = JSON.stringify(input)
  if (!json || json.length <= limit) return input
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const entries = Object.entries(input)
    const longValues = entries.filter(
      ([, v]) => typeof v === 'string' && v.length > limit / 2
    )
    if (longValues.length > 0) {
      const shortened: Record<string, unknown> = Object.fromEntries(entries)
      for (const [key, value] of longValues) {
        shortened[key] = excerpt(
          value,
          Math.max(64, Math.floor(limit / (2 * longValues.length)))
        )
      }
      if (JSON.stringify(shortened).length <= limit) return shortened
    }
  }
  return { excerpt: excerpt(json, limit) }
}

/** A request-only copy of completed calls. IDs, result roles, and pending calls survive replay. */
export function shortenToolHistory(
  messages: UIMessage[],
  limit: number
): UIMessage[] {
  let changed = false
  const next = messages.map((message) => {
    if (message.role !== 'assistant') return message
    let partsChanged = false
    const parts = message.parts.map((part) => {
      if (
        !isToolOrDynamicToolUIPart(part) ||
        (part.state !== 'output-error' && part.state !== 'output-available') ||
        (part.state === 'output-available' && part.preliminary)
      )
        return part
      const previousInput =
        part.input ?? ('rawInput' in part ? part.rawInput : part.input)
      const input = shortenInput(previousInput, limit)
      if (part.state === 'output-error') {
        const errorText = excerpt(part.errorText, limit)
        if (input === previousInput && errorText === part.errorText) return part
        partsChanged = true
        return { ...part, input, errorText }
      }
      const text =
        typeof part.output === 'string'
          ? part.output
          : JSON.stringify(part.output)
      const output =
        text && text.length > limit ? excerpt(text, limit) : part.output
      if (input === previousInput && output === part.output) return part
      partsChanged = true
      return { ...part, input, output }
    })
    if (!partsChanged) return message
    changed = true
    return { ...message, parts }
  })
  return changed ? next : messages
}
