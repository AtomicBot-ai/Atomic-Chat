import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { parseTable, type FilePackage } from './data'
import { geometry } from './geometry'
import { TextPreview } from './TextPreview'
import { previewPackage } from './Documents'
import { Workbook } from './Table'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../RenderMarkdown', () => ({
  RenderMarkdown: ({ content }: { content: string }) => <pre>{content}</pre>,
}))

const bytes = (text: string) => new TextEncoder().encode(text)
const files = (parts: FilePackage['parts']): FilePackage => ({
  sheets: [],
  entries: [],
  parts,
})
const preview = (ext: string, text: string) => (
  <TextPreview ext={ext} text={text} markdown={false} />
)

describe('structured text previews', () => {
  it('keeps newlines, quotes, delimiters, and empty fields', () => {
    expect(
      parseTable('key;value;last\r\n007;"a;""b""\nc";\r\n', false)
    ).toEqual([
      ['key', 'value', 'last'],
      ['007', 'a;"b"\nc', ''],
    ])
    expect(parseTable('a\tb\nc,d\t2', true)).toEqual([
      ['a', 'b'],
      ['c,d', '2'],
    ])
    expect(parseTable('"unfinished', false)).toBeNull()
  })
  it('sorts numerically without changing copied or displayed source', () => {
    const csv = 'name,score\nA,10\nB,2'
    render(preview('csv', csv))
    fireEvent.click(screen.getByText('score'))
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('B')
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    expect(screen.getByText('B3')).toBeVisible()
    fireEvent.click(screen.getByText('workspacePreview.code'))
    expect(document.querySelector('pre')?.textContent).toBe(csv)
  })
  it('changes sheets and preserves the first row as data', () => {
    render(
      <Workbook
        sheets={[
          { name: 'One', rows: [['11']] },
          { name: 'Two', rows: [['22']] },
        ]}
      />
    )
    expect(screen.getByText('11')).toBeVisible()
    fireEvent.click(screen.getByText('Two'))
    expect(screen.getByText('22')).toBeVisible()
    expect(screen.queryByText('11')).toBeNull()
  })
  it('expands records on demand and shows malformed JSON as source', () => {
    const view = render(preview('jsonl', '{"a":1}\n{"b":2}'))
    const items = document.querySelectorAll('details')
    expect(items).toHaveLength(3)
    fireEvent.click(items[1].querySelector('summary')!)
    fireEvent(items[1], new Event('toggle'))
    expect(items[1]).toHaveTextContent('a: 1')
    view.rerender(preview('json', '{"bad"'))
    expect(document.querySelector('pre')?.textContent).toBe('{"bad"')
  })
  it('never rounds a large identifier to a different value', () => {
    const source = '{"id":9007199254740993}'
    render(preview('json', source))
    expect(document.querySelector('pre')?.textContent).toBe(source)
  })
  it('does not insert SVG markup in the application', () => {
    const { container } = render(
      preview('svg', '<svg><script>alert(1)</script></svg>')
    )
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/svg\+xml/)
    )
    expect(container.querySelector('script')).toBeNull()
  })
  it('renders Mermaid in a single diagram block', () => {
    render(preview('mmd', 'graph LR;A-->B'))
    expect(document.querySelector('pre')?.textContent).toBe(
      '```mermaid\ngraph LR;A-->B\n```'
    )
  })
  it('shows saved notebook output without executing HTML', () => {
    const cells = [
      { cell_type: 'markdown', source: ['# Report'] },
      {
        cell_type: 'code',
        source: ['2 + 2'],
        outputs: [{ data: { 'text/html': '<iframe/>', 'text/plain': '4' } }],
      },
    ]
    const { container } = render(preview('ipynb', JSON.stringify({ cells })))
    expect(screen.getByRole('heading')).toHaveTextContent('Report')
    expect(screen.getByText('4')).toBeVisible()
    expect(container.querySelector('iframe')).toBeNull()
  })
  it('highlights a patch with line numbers outside the selection text', async () => {
    const diff = '@@ -1 +1 @@\n-old\n+new'
    const { container } = render(preview('patch', diff))
    await waitFor(() =>
      expect(container.querySelectorAll('[data-line]')).toHaveLength(3)
    )
    expect(container.querySelector('pre')?.textContent).toBe(diff)
    expect(
      container.querySelector('[data-line="3"]')?.parentElement?.className
    ).toContain('emerald')
  })
})

describe('package previews', () => {
  it('renders only embedded Word images, text styles and tables', () => {
    const doc = files([
      [
        'word/document.xml',
        '<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Report</w:t><w:drawing><a:blip r:embed="img"/></w:drawing><w:drawing><a:blip r:embed="url"/></w:drawing></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
      ],
      [
        'word/_rels/document.xml.rels',
        '<Relationships><Relationship Id="img" Target="media/a.png"/><Relationship Id="url" Target="https://example.org/a.png" TargetMode="External"/></Relationships>',
      ],
      ['word/media/a.png', 'data:image/png;base64,AAAA'],
    ])
    const { container } = render(previewPackage(doc, 'docx'))
    expect(screen.getByText('Report')).toHaveStyle('font-weight:bold')
    expect(screen.getByRole('cell')).toHaveTextContent('Total')
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(container.querySelector('img')?.src).toBe(
      'data:image/png;base64,AAAA'
    )
  })
  it('uses the presentation order rather than the archive order', () => {
    const deck = files([
      [
        'ppt/presentation.xml',
        '<presentation xmlns:r="r"><sldId r:id="b"/><sldId r:id="a"/></presentation>',
      ],
      [
        'ppt/_rels/presentation.xml.rels',
        '<Relationships><Relationship Id="a" Target="slides/1.xml"/><Relationship Id="b" Target="slides/2.xml"/></Relationships>',
      ],
      ['ppt/slides/1.xml', '<spRoot><sp><p><t>Last</t></p></sp></spRoot>'],
      ['ppt/slides/2.xml', '<spRoot><sp><p><t>First</t></p></sp></spRoot>'],
    ])
    render(previewPackage(deck, 'pptx'))
    expect(screen.getByText('First')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'next' }))
    expect(screen.getByText('Last')).toBeVisible()
  })
  it('reads the EPUB spine and ignores active content', () => {
    render(
      previewPackage(
        files([
          [
            'META-INF/container.xml',
            '<container><rootfile full-path="Book/book.opf"/></container>',
          ],
          [
            'Book/book.opf',
            '<package><item id="intro" href="intro.xhtml"/><itemref idref="intro"/></package>',
          ],
          [
            'Book/intro.xhtml',
            '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter</h1><script>hidden</script><img src="https://example.org/image"/></body></html>',
          ],
        ]),
        'epub'
      )
    )
    expect(screen.getByRole('heading')).toHaveTextContent('Chapter')
    expect(screen.queryByText('hidden')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
  })
  it('displays archive paths as inert folder entries', () => {
    render(
      previewPackage(
        {
          ...files([]),
          entries: [
            ['docs/a.txt', 10],
            ['docs/b.txt', 20],
          ],
        },
        'zip'
      )
    )
    const folder = screen.getByText('docs')
    fireEvent.click(folder)
    expect(within(folder.parentElement!).getByText('a.txt')).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('triangle previews', () => {
  it('normalizes binary and ASCII STL and triangulates OBJ faces', () => {
    const binary = new Uint8Array(134)
    const view = new DataView(binary.buffer)
    view.setUint32(80, 1, true)
    view.setFloat32(108, 1, true)
    view.setFloat32(124, 1, true)
    const ascii = bytes('vertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0')
    expect(geometry(binary, 'stl')).toEqual(geometry(ascii, 'stl'))
    expect(
      geometry(
        bytes('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf -4 -3 -2 -1'),
        'obj'
      )
    ).toHaveLength(18)
  })
  it('rejects invalid indices and external glTF buffers', () => {
    expect(() => geometry(bytes('v 0 0 0\nf 1 2 3'), 'obj')).toThrow()
    expect(() =>
      geometry(bytes('{"buffers":[{"uri":"../external.bin"}]}'), 'gltf')
    ).toThrow('Unsupported')
  })
})
