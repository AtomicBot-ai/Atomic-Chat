import { describe, it, expect } from 'vitest'
import { ContentType, type ThreadMessage } from '@janhq/core'
import { withToolCallsAsText } from '@/hooks/useTokensCount'
import { getLatestTokenUsage } from '@/containers/ContextSizeControl'

const msg = (over: Partial<ThreadMessage>): ThreadMessage =>
  ({
    id: 'm',
    thread_id: 't',
    role: 'assistant',
    content: [
      { type: ContentType.Text, text: { value: 'hi', annotations: [] } },
    ],
    created_at: 0,
    ...over,
  }) as ThreadMessage

const texts = (m: ThreadMessage) =>
  m.content.map((c) => c.text?.value ?? '').join('\n')

describe('withToolCallsAsText', () => {
  it('counts stored metadata.tool_calls (name, arguments, response)', () => {
    const out = withToolCallsAsText(
      msg({
        metadata: {
          tool_calls: [
            {
              tool: { function: { name: 'shell', arguments: '{"cmd":"ls"}' } },
              response: 'a.txt\nb.txt',
            },
          ],
        },
      })
    )
    expect(texts(out)).toContain('shell({"cmd":"ls"})')
    expect(texts(out)).toContain('a.txt\nb.txt')
  })

  it('converts tool_call content parts without double counting metadata', () => {
    const out = withToolCallsAsText(
      msg({
        content: [
          {
            type: ContentType.ToolCall,
            tool_name: 'web_search',
            input: { q: 'x' },
            output: 'result',
          },
        ],
        metadata: {
          tool_calls: [
            {
              tool: { function: { name: 'web_search', arguments: '{}' } },
              response: 'result',
            },
          ],
        },
      })
    )
    expect(out.content).toHaveLength(1)
    expect(texts(out)).toBe('web_search({"q":"x"})\nresult')
  })

  it('leaves messages without tool calls unchanged', () => {
    const m = msg({})
    expect(withToolCallsAsText(m)).toBe(m)
  })
})

describe('getLatestTokenUsage', () => {
  const withUsage = (id: string, total: number) =>
    msg({ id, metadata: { usage: { totalTokens: total, outputTokens: 100 } } })

  it('uses the latest assistant reply', () => {
    const usage = getLatestTokenUsage([
      withUsage('a', 1000),
      withUsage('b', 5000),
    ])
    expect(usage.totalTokens).toBe(5000)
  })

  it('ignores replies from before the compaction boundary', () => {
    const messages = [
      withUsage('old', 200_000),
      msg({ id: 'boundary', role: 'user' }),
    ]
    expect(getLatestTokenUsage(messages, 'boundary').totalTokens).toBe(0)
  })
  it('discards the last retained reply’s usage when it predates manual compaction', () => {
    const messages = [
      msg({ id: 'boundary', role: 'user' }),
      { ...withUsage('retained', 200_000), created_at: 4 },
    ]
    expect(getLatestTokenUsage(messages, 'boundary', 5).totalTokens).toBe(0)
    expect(getLatestTokenUsage(messages, 'boundary', 3).totalTokens).toBe(
      200_000
    )
  })
})
