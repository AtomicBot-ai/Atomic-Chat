import { describe, it, expect } from 'vitest'
import { repairToolCallArguments } from '../repairToolCall'

describe('repairToolCallArguments', () => {
  it('returns null for already-valid JSON (nothing to repair)', () => {
    expect(
      repairToolCallArguments('{"path":"a.py","content":"print(1)"}')
    ).toBeNull()
  })

  it('returns null for empty / blank input', () => {
    expect(repairToolCallArguments('')).toBeNull()
    expect(repairToolCallArguments('   ')).toBeNull()
  })

  it.each([
    '{"content":"unfinished',
    '{"content":"ends in a literal brace}',
    '{"path":"a.py","nested":{"content":"partial"}',
    '{"path":"a.py","content":"partial",',
  ])('refuses incomplete argument objects: %s', (broken) => {
    expect(repairToolCallArguments(broken)).toBeNull()
  })

  it('repairs unescaped literal newlines inside a string value', () => {
    const broken = '{"content":"line1\nline2\ndef execute(self):\n    pass"}'

    const repaired = repairToolCallArguments(broken)
    expect(repaired).not.toBeNull()

    const parsed = JSON.parse(repaired as string)
    expect(parsed.content).toContain('line1')
    expect(parsed.content).toContain('def execute')
  })

  it('repairs a trailing comma in a complete object', () => {
    const broken = '{"path":"a.py","content":"x = 1",}'

    const repaired = repairToolCallArguments(broken)
    expect(repaired).not.toBeNull()

    const parsed = JSON.parse(repaired as string)
    expect(parsed.path).toBe('a.py')
    expect(parsed.content).toBe('x = 1')
  })

  it('returns null when input is not recoverable JSON at all', () => {
    expect(repairToolCallArguments('this is not json and cannot be fixed')).toBeNull()
  })
})
