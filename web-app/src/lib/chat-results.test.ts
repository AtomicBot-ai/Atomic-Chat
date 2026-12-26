import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { collectChatResources } from './chat-results'

const workspace = {
  primaryRoot: { rootId: 'work', path: '/work', name: 'work', canEdit: true },
  externalRoots: [
    { rootId: 'docs', path: 'D:\\docs', name: 'docs', canEdit: true },
  ],
}
const reply = (text: string, id = 'a'): UIMessage => ({
  id,
  role: 'assistant',
  parts: [{ type: 'text', text }],
})

describe('chat results', () => {
  it('merges metadata-only attachments with restored parts and keeps inputs separate', () => {
    const { inputs, results } = collectChatResources([
      {
        id: 'user',
        role: 'user',
        parts: [
          { type: 'text', text: '```js\nexample\n```' },
          { type: 'file', url: '/brief.md', mediaType: 'text/markdown' },
          {
            type: 'file',
            url: 'data:image/png;base64,AA==',
            mediaType: 'image/png',
          },
          {
            type: 'file',
            url: 'data:audio/wav;base64,AA==',
            mediaType: 'audio/wav',
          },
        ],
        metadata: {
          file_attachments: [
            { name: 'brief.md', path: '/brief.md', fileType: 'md' },
            { name: 'demo.mp4', path: '/demo.mp4', kind: 'video' },
          ],
          inline_file_contents: [
            { name: 'brief.md', content: 'Brief' },
            { name: 'demo.mp4', content: 'Video note' },
          ],
        },
      },
      reply('```tsx title="src/Form.tsx"\nexport const Form = 1\n```'),
    ])
    expect(inputs).toHaveLength(4)
    expect(inputs[0]).toMatchObject({
      name: 'brief.md',
      inlineContent: 'Brief',
    })
    expect(inputs[1].kind).toBe('image')
    expect(inputs[2].mimeType).toBe('audio/wav')
    expect(inputs[3].inlineContent).toBeUndefined()
    expect(results).toMatchObject([
      { kind: 'code', name: 'Form.tsx', code: 'export const Form = 1' },
    ])
  })

  it('only lists closed fences and downloadable links outside code, in display order', () => {
    const first = reply(
      [
        '[Brief](https://example.org/a.md?v=1) [Docs](https://example.org/docs)',
        '~~~python',
        'print("hello")',
        '~~~',
        '`[Example](https://example.org/example.csv)`',
        '```md',
        '[Example](https://example.org/sample.pdf)',
      ].join('\r\n')
    )
    const resources = collectChatResources([first])
    expect(resources.results).toMatchObject([
      {
        name: 'Brief',
        fileType: 'md',
        externalUrl: 'https://example.org/a.md?v=1',
      },
      { name: 'snippet-1.py', code: 'print("hello")' },
    ])
    const next = collectChatResources([first, reply('More', 'b')])
    expect(next.results[0]).toBe(resources.results[0])
    expect(next.results[1]).toBe(resources.results[1])
  })

  it('scopes successful writes and file links to workspace roots and deduplicates paths', () => {
    const write = (path: string, output: unknown = 'Saved') => ({
      type: 'tool-write' as const,
      toolCallId: path,
      state: 'output-available' as const,
      input: { path },
      output,
    })
    const { results } = collectChatResources(
      [
        {
          id: 'tools',
          role: 'assistant',
          parts: [
            write('./src/app.ts'),
            write('/work/src/app.ts'),
            { ...write('D:\\docs\\brief.md'), type: 'tool-os.fs.edit' },
            write('bad.md', { ok: false }),
            write('failed.md', { isError: true }),
            write('private.txt', { error: 'Denied' }),
            write('../outside.txt'),
            write('/work-other/report.txt'),
          ],
        },
        reply(
          '[App](https://atomic.local/open-file?path=%2Fwork%2Fsrc%2Fapp.ts)'
        ),
      ],
      workspace
    )
    expect(results).toMatchObject([
      {
        name: 'App',
        workspace: { rootId: 'work', relativePath: 'src/app.ts' },
      },
      {
        name: 'brief.md',
        workspace: { rootId: 'docs', relativePath: 'brief.md' },
      },
    ])
    expect(results.every((item) => !item.path)).toBe(true)
  })

  it('ignores arbitrary local paths and unsafe links supplied by an assistant', () => {
    const { results } = collectChatResources(
      [
        reply(
          '[A](file:///work/a.pdf) [B](javascript:alert) [C](/private/a.pdf) [D](data:text/html,test)'
        ),
      ],
      workspace
    )
    expect(results).toEqual([])
  })
})
