import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { IconCode, IconEye } from '@tabler/icons-react'
import Markdown from 'react-markdown'
import {
  bundledLanguages,
  codeToTokens,
  type BundledLanguage,
  type ThemedToken,
} from 'shiki'
import { useTheme } from '@/hooks/useTheme'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { LANG_TO_EXT } from '@/lib/codeBlockFilename'
import { RenderMarkdown } from '../RenderMarkdown'
import { CopyButton } from '../CopyButton'
import { DataTable } from './Table'
import { parseTable } from './data'

const languages = new Map(
  Object.entries(LANG_TO_EXT)
    .reverse()
    .map(([lang, ext]) => [ext, lang])
)
for (const [lang, extensions] of Object.entries({
  javascript: ['mjs', 'cjs'],
  typescript: ['mts', 'cts'],
  python: ['pyi', 'pyw'],
  cpp: ['h', 'hpp', 'hh', 'cc', 'cxx'],
  json: ['ndjson', 'jsonl', 'ipynb'],
  xml: ['svg'],
  shellscript: ['bash', 'sh', 'zsh'],
  ini: ['cfg', 'conf', 'env', 'properties', 'editorconfig'],
  kotlin: ['kts'],
  graphql: ['gql'],
  latex: ['tex'],
  ruby: ['gemfile'],
  fsharp: ['fs'],
  diff: ['patch'],
}))
  for (const ext of extensions) languages.set(ext, lang)

function language(ext: string) {
  return [languages.get(ext), ext].find(
    (l): l is BundledLanguage => !!l && Object.hasOwn(bundledLanguages, l)
  )
}

function Code({ text, lang }: { text: string; lang: BundledLanguage }) {
  const dark = useTheme((s) => s.isDark)
  const [lines, setLines] = useState<ThemedToken[][]>()
  useEffect(() => {
    let active = true
    codeToTokens(text, { lang, theme: dark ? 'one-dark-pro' : 'one-light' })
      .then(({ tokens }) => {
        if (active) setLines(tokens)
      })
      .catch(() => {
        if (active) setLines(undefined)
      })
    return () => {
      active = false
    }
  }, [text, lang, dark])
  const diff = lang === 'diff'
  return (
    <pre className="min-w-full w-max py-3 font-mono text-xs leading-5 select-text">
      {lines
        ? lines.map((line, i) => {
            const prefix = diff ? line[0]?.content[0] : ''
            return (
              <span
                key={i}
                className={
                  prefix === '+'
                    ? 'block bg-emerald-500/15'
                    : prefix === '-'
                      ? 'block bg-red-500/15'
                      : prefix === '@'
                        ? 'block bg-blue-500/10'
                        : 'block'
                }
              >
                <span
                  aria-hidden
                  data-line={i + 1}
                  className="mr-4 inline-block min-w-10 text-right text-muted-foreground before:content-[attr(data-line)]"
                />
                {line.map((token, j) => (
                  <span key={j} style={{ color: token.color }}>
                    {token.content}
                  </span>
                ))}
                {i < lines.length - 1 ? '\n' : ''}
              </span>
            )
          })
        : text}
    </pre>
  )
}

function JsonNode({
  name,
  value,
  root = false,
}: {
  name?: string
  value: unknown
  root?: boolean
}) {
  const [open, setOpen] = useState(root)
  const [limit, setLimit] = useState(100)
  const label =
    name !== undefined ? (
      <span className="text-muted-foreground">{name}: </span>
    ) : null
  if (!value || typeof value !== 'object')
    return (
      <div className="pl-4">
        {label}
        <span
          className={
            typeof value === 'string'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-blue-700 dark:text-blue-400'
          }
        >
          {JSON.stringify(value)}
        </span>
      </div>
    )
  const entries = Object.entries(value)
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">
        {label}
        {Array.isArray(value)
          ? '[' + entries.length + ']'
          : '{' + entries.length + '}'}
      </summary>
      {open && (
        <div className="ml-1 border-l pl-3">
          {entries.slice(0, limit).map(([key, v]) => (
            <JsonNode key={key} name={key} value={v} />
          ))}
          {entries.length > limit && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLimit((n) => n + 100)}
            >
              +{Math.min(100, entries.length - limit)} …
            </Button>
          )}
        </div>
      )}
    </details>
  )
}

const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((s) => typeof s === 'string').join('')
    : typeof value === 'string'
      ? value
      : ''

function notebook(text: string) {
  const { cells, metadata } = JSON.parse(text)
  if (!Array.isArray(cells) || !cells.length || cells.length > 500) return null
  const lang = language(strings(metadata?.language_info?.name) || 'python')
  return (
    <div className="space-y-4 p-4">
      {cells.map((cell, i) => {
        const source = strings(cell.source)
        if (cell.cell_type === 'markdown')
          return (
            <div key={i} className="markdown">
              <Markdown
                skipHtml
                disallowedElements={['img', 'a']}
                unwrapDisallowed
              >
                {source}
              </Markdown>
            </div>
          )
        return (
          <section key={i} className="overflow-hidden rounded-lg border">
            <div className="overflow-auto bg-muted/40">
              {lang && source.length < 16000 && i < 50 ? (
                <Code text={source} lang={lang} />
              ) : (
                <pre className="p-3">{source}</pre>
              )}
            </div>
            {Array.isArray(cell.outputs) &&
              cell.outputs.map(
                (
                  out: {
                    text?: unknown
                    data?: Record<string, unknown>
                    traceback?: string[]
                  },
                  j: number
                ) => {
                  const png = strings(out.data?.['image/png'])
                  const output =
                    strings(out.text ?? out.data?.['text/plain']) ||
                    out.traceback?.join('\n')
                  return (
                    <div key={j} className="overflow-auto border-t p-3">
                      {png ? (
                        <img alt="" src={'data:image/png;base64,' + png} />
                      ) : (
                        <pre className="text-xs">{output}</pre>
                      )}
                    </div>
                  )
                }
              )}
          </section>
        )
      })}
    </div>
  )
}

// Large numeric identifiers must never be shown rounded in the tree. Use
// the exact source when a value cannot be represented by a JS number.
function parseJson(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (
      typeof value === 'number' &&
      (!Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value)))
    )
      throw Error('Inexact number')
    return value
  })
}

function renderText(text: string, ext: string): ReactNode {
  if (ext === 'csv' || ext === 'tsv') {
    const rows = parseTable(text, ext === 'tsv')
    return rows ? <DataTable rows={rows} /> : null
  }
  if (ext === 'svg') {
    // An image context disables scripts and external resources in SVG.
    return (
      <div className="flex h-full items-center justify-center bg-white p-4">
        <img
          className="max-h-full max-w-full"
          alt="SVG"
          src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text)}
        />
      </div>
    )
  }
  if (ext === 'mmd' || ext === 'mermaid') {
    if (text.length > 50000 || /^[ \t]*```/m.test(text)) return null
    return (
      <div className="p-3">
        <RenderMarkdown content={'```mermaid\n' + text + '\n```'} />
      </div>
    )
  }
  if (ext === 'ipynb') return notebook(text)
  if (['json', 'jsonl', 'ndjson'].includes(ext)) {
    const value =
      ext === 'json'
        ? parseJson(text)
        : text
            .split(/\r?\n/)
            .filter((s) => s.trim())
            .map(parseJson)
    return (
      <div className="p-4 font-mono text-xs leading-6 whitespace-pre-wrap wrap-anywhere">
        <JsonNode value={value} root />
      </div>
    )
  }
  const lang = language(ext)
  if (
    lang &&
    text.length <= 100000 &&
    text.split('\n').every((line) => line.length < 4096)
  )
    return <Code text={text} lang={lang} />
  return null
}

export function TextPreview({
  text,
  ext,
  markdown,
  truncated,
}: {
  text: string
  ext: string
  markdown: boolean
  truncated?: boolean
}) {
  const { t } = useTranslation('chat')
  const [source, setSource] = useState(false)
  const rendered = useMemo(() => {
    if (markdown)
      return (
        <div className="px-6 py-4">
          <RenderMarkdown content={text} />
        </div>
      )
    if (truncated) return null
    try {
      return renderText(text, ext)
    } catch {
      return null
    }
  }, [text, ext, markdown, truncated])
  return (
    <>
      <div className="@container/preview flex shrink-0 items-center gap-1 border-b bg-muted/50 px-2 py-1">
        {rendered &&
          [false, true].map((raw) => {
            const Icon = raw ? IconCode : IconEye
            const title = raw ? t('workspacePreview.code') : t('common:preview')
            return (
              <Button
                key={title}
                size="sm"
                variant={source === raw ? 'secondary' : 'ghost'}
                title={title}
                aria-label={title}
                aria-pressed={source === raw}
                onClick={() => setSource(raw)}
              >
                <Icon className="size-4 @sm/preview:hidden" aria-hidden />
                <span className="hidden @sm/preview:inline">{title}</span>
              </Button>
            )
          })}
        <CopyButton
          text={text}
          ariaLabel={t('common:copy')}
          className="ml-auto"
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto select-text">
        {rendered && !source ? (
          rendered
        ) : (
          <pre className="p-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {text}
          </pre>
        )}
      </div>
    </>
  )
}
