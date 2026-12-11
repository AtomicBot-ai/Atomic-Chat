import { jsonrepair } from 'jsonrepair'

/**
 * Repair malformed syntax only inside a complete argument object. The SDK
 * can call this hook before it delivers the stream's finish reason. Never
 * let the repair library invent the missing tail of an executable tool call.
 */
export function repairToolCallArguments(rawInput: string): string | null {
  if (typeof rawInput !== 'string') return null
  const input = rawInput.trim()
  if (!input.startsWith('{') || !input.endsWith('}')) return null

  const expected: string[] = []
  let quoted = false
  let escaped = false
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{') expected.push('}')
    else if (char === '[') expected.push(']')
    else if (char === '}' || char === ']') {
      if (expected.pop() !== char) return null
      if (expected.length === 0 && index !== input.length - 1) return null
    }
  }
  if (quoted || expected.length > 0) return null

  // Already valid — nothing to repair (the error was likely schema-related,
  // which a JSON fixer can't help with).
  try {
    JSON.parse(rawInput)
    return null
  } catch {
    // fall through to repair
  }

  try {
    const repaired = jsonrepair(rawInput)
    // Tool-call arguments are always a JSON object. jsonrepair will happily
    // coerce arbitrary garbage into a quoted string ("foo"), which is valid
    // JSON but useless here — reject anything that isn't a plain object so we
    // don't feed a bogus scalar back into schema validation.
    const parsed = JSON.parse(repaired)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null
    }
    return repaired
  } catch {
    return null
  }
}
