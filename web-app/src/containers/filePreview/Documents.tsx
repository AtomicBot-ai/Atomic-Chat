import type { CSSProperties, ReactNode } from 'react'
import { Workbook } from './Table'
import { Archive, Pages } from './PackageViews'
import type { FilePackage } from './data'
type Parts = Map<string, string>
function xml(parts: Parts, path: string) {
  const source = parts.get(path)
  if (!source || /<!ENTITY/i.test(source)) throw Error('Invalid document part')
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (
    doc.getElementsByTagName('parsererror').length ||
    doc.getElementsByTagName('*').length > 60000
  )
    throw Error('Invalid document')
  return doc.documentElement
}
const all = (node: Element, name: string) =>
  Array.from(node.getElementsByTagNameNS('*', name))
const first = (node: Element | null, name: string) =>
  node?.getElementsByTagNameNS('*', name).item(0) ?? null
const attr = (node: Element | null, name: string) =>
  node?.getAttribute(name) ?? ''
const children = (node: Element, name: string) =>
  Array.from(node.children).filter((c) => c.localName === name)

// Resolve references against the in-memory package only. Never fetch a target,
// navigate to a relationship, or insert document markup into the host DOM.
function member(base: string, href: string) {
  const path = href.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const part of decodeURIComponent(href.split('#')[0]).split('/')) {
    if (part === '..') path.pop()
    else if (part && part !== '.') path.push(part)
  }
  return path.join('/')
}
function relations(parts: Parts, path: string) {
  const rel = path.replace(/([^/]+)$/, '_rels/$1.rels')
  const map = new Map<string, string>()
  if (parts.has(rel))
    for (const item of all(xml(parts, rel), 'Relationship')) {
      if (attr(item, 'TargetMode') !== 'External')
        map.set(attr(item, 'Id'), member(path, attr(item, 'Target')))
    }
  return map
}
function picture(parts: Parts, path: string | undefined) {
  const src = path && parts.get(path)
  return src?.startsWith('data:image/') ? (
    <img
      className="mx-auto max-h-full max-w-full object-contain"
      src={src}
      alt=""
    />
  ) : null
}

function word(parts: Parts) {
  const path = 'word/document.xml'
  const rel = relations(parts, path)
  const body = first(xml(parts, path), 'body')
  if (!body) return null
  function block(node: Element, i: number): ReactNode {
    if (node.localName === 'tbl')
      return (
        <table
          key={i}
          className="my-4 w-full table-fixed border-collapse text-sm"
        >
          <tbody>
            {children(node, 'tr').map((tr, r) => (
              <tr key={r} className="first:bg-gray-100">
                {children(tr, 'tc').map((td, c) => (
                  <td key={c} className="border border-gray-300 p-2">
                    {children(td, 'p').map(block)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )
    if (node.localName !== 'p') return null
    const style = attr(first(node, 'pStyle'), 'w:val')
    const align = attr(first(node, 'jc'), 'w:val')
    const heading = /^(title|heading1)$/i.test(style)
      ? 'text-2xl font-bold'
      : /^heading/i.test(style)
        ? 'text-lg font-semibold'
        : ''
    return (
      <p
        key={i}
        className={'mb-2 min-h-3 whitespace-pre-wrap ' + heading}
        style={{
          textAlign:
            align === 'center'
              ? 'center'
              : align === 'right'
                ? 'right'
                : 'left',
        }}
      >
        {first(node, 'numPr') ? '• ' : null}
        {all(node, 'r').map((run, j) => {
          const enabled = (key: string) =>
            !!first(run, key) &&
            !['false', '0'].includes(attr(first(run, key), 'w:val'))
          const color = attr(first(run, 'color'), 'w:val')
          const size = Number(attr(first(run, 'sz'), 'w:val')) / 2
          return (
            <span
              key={j}
              style={{
                fontWeight: enabled('b') ? 'bold' : undefined,
                fontStyle: enabled('i') ? 'italic' : undefined,
                textDecoration: enabled('u') ? 'underline' : undefined,
                color: /^[0-9a-f]{6}$/i.test(color) ? '#' + color : undefined,
                fontSize: size > 0 ? Math.min(size, 48) + 'pt' : undefined,
              }}
            >
              {Array.from(run.children).map((el, k) => {
                if (el.localName === 't') return el.textContent
                if (el.localName === 'br') return <br key={k} />
                if (el.localName === 'tab') return '\t'
                if (el.localName === 'drawing')
                  return (
                    <span key={k}>
                      {picture(
                        parts,
                        rel.get(attr(first(el, 'blip'), 'r:embed'))
                      )}
                    </span>
                  )
                return null
              })}
            </span>
          )
        })}
      </p>
    )
  }
  return (
    <div className="h-full overflow-auto bg-muted/40 p-3 select-text">
      <article className="mx-auto min-h-full max-w-3xl bg-white px-[8%] py-[9%] text-sm leading-relaxed wrap-anywhere text-gray-900 shadow-sm">
        {Array.from(body.children).map(block)}
      </article>
    </div>
  )
}

function presentation(parts: Parts) {
  const path = 'ppt/presentation.xml'
  const doc = xml(parts, path)
  const rel = relations(parts, path)
  const size = first(doc, 'sldSz')
  const width = +attr(size, 'cx') || 12192000,
    height = +attr(size, 'cy') || 6858000
  const paths = all(doc, 'sldId')
    .map((el) => rel.get(attr(el, 'r:id')))
    .filter((p): p is string => !!p && parts.has(p))
  if (!paths.length) return null
  return (
    <Pages
      paths={paths}
      render={(path) => {
        const slide = xml(parts, path)
        const refs = relations(parts, path)
        const shapes = Array.from(slide.getElementsByTagName('*')).filter(
          (el) => ['sp', 'pic', 'graphicFrame'].includes(el.localName)
        )
        const positioned = shapes.every((el) => first(el, 'xfrm'))
        const background = attr(first(first(slide, 'bg'), 'srgbClr'), 'val')
        return (
          <div className="@container p-2">
            <section
              className="relative overflow-hidden bg-white text-gray-900 shadow-sm"
              style={{
                aspectRatio: positioned ? width / height : undefined,
                backgroundColor: /^[a-f\d]{6}$/i.test(background)
                  ? '#' + background
                  : undefined,
              }}
            >
              {shapes.map((el, i) => {
                const transform = first(el, 'xfrm')
                const offset = transform && first(transform, 'off'),
                  extent = transform && first(transform, 'ext')
                const box: CSSProperties = positioned
                  ? {
                      position: 'absolute',
                      left: (100 * +attr(offset, 'x')) / width + '%',
                      top: (100 * +attr(offset, 'y')) / height + '%',
                      width: (100 * +attr(extent, 'cx')) / width + '%',
                      height: (100 * +attr(extent, 'cy')) / height + '%',
                      fontSize: '2cqw',
                      overflow: 'hidden',
                    }
                  : { padding: '1rem' }
                const fill = first(el, 'spPr')
                const color = fill && attr(first(fill, 'srgbClr'), 'val')
                if (color && /^[a-f\d]{6}$/i.test(color))
                  box.backgroundColor = '#' + color
                if (el.localName === 'pic')
                  return (
                    <div key={i} style={box}>
                      {picture(
                        parts,
                        refs.get(attr(first(el, 'blip'), 'r:embed'))
                      )}
                    </div>
                  )
                const title = /title/i.test(attr(first(el, 'ph'), 'type'))
                return (
                  <div
                    key={i}
                    style={box}
                    className={
                      'leading-tight wrap-anywhere ' +
                      (title ? 'text-xl font-bold' : '')
                    }
                  >
                    {all(el, 'p').map((p, j) => (
                      <p
                        key={j}
                        className={
                          attr(first(p, 'pPr'), 'algn') === 'ctr'
                            ? 'text-center'
                            : ''
                        }
                      >
                        {all(p, 't').map((t, k) => {
                          const props =
                            t.parentElement && first(t.parentElement, 'rPr')
                          const points = +attr(props, 'sz') / 100
                          const ink =
                            props && attr(first(props, 'srgbClr'), 'val')
                          return (
                            <span
                              key={k}
                              style={{
                                fontSize:
                                  positioned && points
                                    ? ((points * 12700) / width) * 100 + 'cqw'
                                    : undefined,
                                fontWeight:
                                  attr(props, 'b') === '1' ? 'bold' : undefined,
                                color:
                                  ink && /^[a-f\d]{6}$/i.test(ink)
                                    ? '#' + ink
                                    : undefined,
                              }}
                            >
                              {t.textContent}
                            </span>
                          )
                        })}
                      </p>
                    ))}
                  </div>
                )
              })}
            </section>
          </div>
        )
      }}
    />
  )
}

function epub(parts: Parts) {
  const opf = attr(
    first(xml(parts, 'META-INF/container.xml'), 'rootfile'),
    'full-path'
  )
  const book = xml(parts, opf)
  const manifest = new Map(
    all(book, 'item').map((item) => [
      attr(item, 'id'),
      member(opf, attr(item, 'href')),
    ])
  )
  const paths = all(book, 'itemref')
    .map((ref) => manifest.get(attr(ref, 'idref')))
    .filter((p): p is string => !!p && parts.has(p))
  if (!paths.length) return null
  return (
    <Pages
      paths={paths}
      render={(path) => {
        const body = first(xml(parts, path), 'body')
        if (!body) return null
        function render(node: Node, i: number, depth: number): ReactNode {
          if (node.nodeType === 3) return node.textContent
          if (
            !(node instanceof Element) ||
            depth > 40 ||
            ['style', 'script', 'iframe', 'object'].includes(node.localName)
          )
            return null
          const content = Array.from(node.childNodes).map((c, j) =>
            render(c, j, depth + 1)
          )
          switch (node.localName) {
            case 'h1':
            case 'h2':
            case 'h3':
              return (
                <h2 key={i} className="my-5 text-2xl font-bold">
                  {content}
                </h2>
              )
            case 'p':
            case 'div':
            case 'li':
              return (
                <div key={i} className="mb-3">
                  {content}
                </div>
              )
            case 'br':
              return <br key={i} />
            case 'em':
            case 'i':
              return <em key={i}>{content}</em>
            case 'strong':
            case 'b':
              return <strong key={i}>{content}</strong>
            case 'img':
            case 'image':
              return (
                <span key={i}>
                  {picture(
                    parts,
                    member(path, attr(node, 'src') || attr(node, 'xlink:href'))
                  )}
                </span>
              )
            default:
              return content
          }
        }
        return (
          <article className="mx-auto max-w-prose p-6 font-serif leading-relaxed wrap-anywhere">
            {render(body, 0, 0)}
          </article>
        )
      }}
    />
  )
}

export function previewPackage(data: FilePackage, ext: string) {
  const parts = new Map(data.parts)
  if (ext === 'docx') return word(parts)
  if (ext === 'pptx') return presentation(parts)
  if (ext === 'epub') return epub(parts)
  if (data.sheets.length) return <Workbook sheets={data.sheets} />
  if (['zip', 'tar', 'tgz', 'gz'].includes(ext))
    return <Archive entries={data.entries} />
  return null
}
