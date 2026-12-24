import { Components } from 'react-markdown'
import type { agentFileLinks } from '@/lib/pi/file-links'
import {
  isValidElement,
  memo,
  useEffect,
  useMemo,
  useRef,
  type ComponentType,
  type MemoExoticComponent,
  type ReactNode,
} from 'react'
import { cn, disableIndentedCodeBlockPlugin } from '@/lib/utils'
import { ttftEnabled, ttftMark, ttftReport } from '@/lib/ttft-timing'
import { resolveCodeBlockFileName } from '@/lib/codeBlockFilename'
// import 'katex/dist/katex.min.css'
import {
  defaultRehypePlugins,
  Streamdown,
  type MermaidErrorComponentProps,
} from 'streamdown'
import { cjk } from '@streamdown/cjk'
import { code } from '@streamdown/code'
import { mermaid } from '@streamdown/mermaid'

import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import {
  annotateChatTasks,
  ChatTaskScope,
  type TaskScope,
} from '@/lib/chat-tasks'
import { ChatTaskInput, ChatTaskMarkdownBlock } from './ChatTaskCheckbox'
import { MermaidError } from '@/components/MermaidError'
import { ArtifactStreamingProvider, ArtifactTrigger } from './ArtifactPanel'

interface MarkdownProps {
  content: string
  className?: string
  components?: Components
  isUser?: boolean
  isStreaming?: boolean
  messageId?: string
  isAnimating?: boolean
  enableHtmlPreview?: boolean
  allowRawHtml?: boolean
  taskScope?: TaskScope
  fileLinks?: ReturnType<typeof agentFileLinks>
}

const HTML_LANGUAGES = new Set(['html', 'htm'])

// Stable plugin configuration shared by the top-level renderer and the nested
// renderer used to delegate non-HTML code blocks back to streamdown.
const REMARK_PLUGINS = [remarkGfm, remarkMath, disableIndentedCodeBlockPlugin]
const REHYPE_PLUGINS = [rehypeKatex, defaultRehypePlugins.harden]
const REHYPE_PLUGINS_WITH_TASKS = [...REHYPE_PLUGINS, annotateChatTasks]
const REHYPE_PLUGINS_WITH_RAW_HTML = [
  defaultRehypePlugins.raw,
  defaultRehypePlugins.sanitize,
  defaultRehypePlugins.harden,
  rehypeKatex,
]
const STREAMDOWN_PLUGINS = { code, mermaid, cjk }
const STREAMDOWN_CONTROLS = { mermaid: { fullscreen: false } }

/** Pick a fence longer than any backtick run inside the code. */
function makeFence(source: string): string {
  const runs = source.match(/`+/g)
  let longest = 0
  if (runs) {
    for (const run of runs) longest = Math.max(longest, run.length)
  }
  return '`'.repeat(Math.max(3, longest + 1))
}

// Some models emit a full HTML document as raw text (no ```html fence),
// especially when asked to "output only the document". Wrap it in a fence so
// the artifact pipeline still renders a preview. Conservative: only when the
// document is at the very start, and never when already fenced.
function wrapBareHtmlDocument(content: string): string {
  const leading = content.match(/^\s*/)?.[0] ?? ''
  const rest = content.slice(leading.length)
  if (rest.startsWith('```')) return content
  const lower = rest.toLowerCase()
  if (!lower.startsWith('<!doctype html') && !lower.startsWith('<html')) {
    return content
  }
  const fence = makeFence(rest)
  return `${leading}${fence}html\n${rest}\n${fence}`
}

/** Best-effort extraction of the raw text from a `code` element's children. */
function extractCodeText(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) {
    return children
      .map((child) =>
        typeof child === 'string'
          ? child
          : isValidElement(child) &&
              typeof (child.props as { children?: unknown })?.children ===
                'string'
            ? (child.props as { children: string }).children
            : ''
      )
      .join('')
  }
  if (
    isValidElement(children) &&
    typeof (children.props as { children?: unknown })?.children === 'string'
  ) {
    return (children.props as { children: string }).children
  }
  return ''
}

const REACT_MEMO_TYPE = Symbol.for('react.memo')

function isMemoComponent(
  type: unknown
): type is MemoExoticComponent<ComponentType<Record<string, unknown>>> {
  return (
    typeof type === 'object' &&
    type !== null &&
    (type as { $$typeof?: symbol }).$$typeof === REACT_MEMO_TYPE
  )
}

/**
 * `pre` for the nested renderer that delegates code blocks back to streamdown.
 *
 * streamdown 2.1.1 memoises its `code` renderer on the hast node's start/end
 * line and column. The nested renderer always receives a closed fence, so a
 * final line that is still growing keeps the exact same position and the
 * block never re-renders: it froze at the first token of its last line, and
 * the copy button inside that subtree copied the stale text (#263). A new
 * line moves `end.line`, which is why every line but the last was intact.
 *
 * streamdown's own `pre` just returns its child — the memoised `code`
 * element — so render that element's inner component directly and the
 * position comparator is never consulted. The `Block` memo one level up still
 * skips unchanged content. Falls back to the child untouched if it isn't a
 * memo element. Delete once the app moves to upstream streamdown ≥ 2.6, whose
 * comparator already accounts for this.
 */
const UnmemoizedCodePre: Components['pre'] = ({ children }) => {
  const child = Array.isArray(children)
    ? children.find(isValidElement)
    : children
  if (!isValidElement(child) || !isMemoComponent(child.type)) return children
  const Inner = child.type.type
  return <Inner {...(child.props as Record<string, unknown>)} />
}

/**
 * Anything Markdown would turn into markup: inline code, emphasis, links,
 * HTML, math, escapes, entities, tables, autolinks (URLs and e-mail
 * addresses) and block markers at a line start (headings, quotes, lists,
 * rules, setext underlines). Short text without any of it renders the same
 * as plain text, so only such text may skip the Markdown renderer.
 */
const MARKDOWN_SYNTAX =
  /[`*_~[\]<>#|\\$&@]|^[ \t]*(?:[-+=]|\d+[.)])|https?:\/\/|www\./im

// Cache for normalized LaTeX content
const latexCache = new Map<string, string>()

const repairStrongMarkers = (text: string): string =>
  text.replace(
    /\*\*([ \t]*)([^*\r\n]*?[^\s*])([ \t]*)\*\*/g,
    (match, leading: string, value: string, trailing: string) =>
      leading || trailing ? `**${value}**` : match
  )

/** Repair whitespace inside strong markers while leaving Markdown code intact. */
const normalizeMalformedStrong = (input: string): string => {
  let fence: { marker: string; length: number } | null = null
  const chunks = input.split(/(\n)/)

  return chunks
    .map((line, index) => {
      if (index % 2 === 1) return line

      const fenceRun = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
      if (fence) {
        const closingRun = line.match(
          /^ {0,3}(`+|~+)[ \t]*\r?$/
        )?.[1]
        if (
          closingRun?.[0] === fence.marker &&
          closingRun.length >= fence.length
        ) {
          fence = null
        }
        return line
      }
      if (fenceRun) {
        fence = { marker: fenceRun[0], length: fenceRun.length }
        return line
      }

      let result = ''
      let cursor = 0
      while (cursor < line.length) {
        const codeStart = line.indexOf('`', cursor)
        if (codeStart < 0) {
          result += repairStrongMarkers(line.slice(cursor))
          break
        }

        result += repairStrongMarkers(line.slice(cursor, codeStart))
        let runEnd = codeStart + 1
        while (line[runEnd] === '`') runEnd += 1
        const delimiter = line.slice(codeStart, runEnd)
        let codeEnd = line.indexOf(delimiter, runEnd)
        while (
          codeEnd >= 0 &&
          (line[codeEnd - 1] === '`' ||
            line[codeEnd + delimiter.length] === '`')
        ) {
          codeEnd = line.indexOf(delimiter, codeEnd + delimiter.length)
        }
        if (codeEnd < 0) {
          result += line.slice(codeStart)
          break
        }

        const afterCode = codeEnd + delimiter.length
        result += line.slice(codeStart, afterCode)
        cursor = afterCode
      }
      return result
    })
    .join('')
}

/**
 * Optimized preprocessor: normalize LaTeX fragments into $ / $$.
 * Uses caching to avoid reprocessing the same content.
 */
const normalizeLatex = (input: string): string => {
  // Check cache first
  if (latexCache.has(input)) {
    return latexCache.get(input)!
  }

  const segments = input.split(/(```[\s\S]*?```|`[^`]*`|<[a-zA-Z/_!][^>]*>)/g)

  let result = ''

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    if (!segment) continue

    // Captured code blocks, inline code, html tags
    if (i % 2 === 1) {
      result += segment
      continue
    }

    let s = segment

    // --- Escape suspicious $<number> to prevent Markdown from treating it as LaTeX
    // Example: "$1" → "\$1"
    s = s.replace(/\$(\d+)(?![^\n]*\$([^\d]|$))/g, (_, num) => '\\$' + num)

    // --- Display math: \[...\] surrounded by newlines
    if (s.includes('\\['))
      s = s.replace(
        /(^|\n)\\\[\s*\n([\s\S]*?)\n\s*\\\](?=\n|$)/g,
        (_, pre, inner) => `${pre}$$\n${inner.trim()}\n$$`
      )

    // --- Inline math: space \( ... \)
    if (s.includes('\\('))
      s = s.replace(
        /(^|[^$\\])\\\((.+?)\\\)(?=[^$\\]|$)/g,
        (_, pre, inner) => `${pre}$${inner.trim()}$`
      )

    result += s
  }

  // Cache the result (with size limit to prevent memory leaks)
  if (latexCache.size > 100) {
    const firstKey = latexCache.keys().next().value || ''
    latexCache.delete(firstKey)
  }
  latexCache.set(input, result)

  return result
}

function RenderMarkdownComponent({
  content,
  className,
  isUser,
  components,
  messageId,
  isAnimating,
  isStreaming,
  enableHtmlPreview,
  allowRawHtml,
  taskScope,
  fileLinks,
}: MarkdownProps) {
  const remarkPlugins = useMemo(
    () => (fileLinks ? [...REMARK_PLUGINS, fileLinks] : REMARK_PLUGINS),
    [fileLinks]
  )
  const tasks = !!taskScope && !allowRawHtml
  const rehypePlugins = allowRawHtml
    ? REHYPE_PLUGINS_WITH_RAW_HTML
    : tasks
      ? REHYPE_PLUGINS_WITH_TASKS
      : REHYPE_PLUGINS

  const normalizedContent = useMemo(() => {
    const prepared = enableHtmlPreview ? wrapBareHtmlDocument(content) : content
    return normalizeLatex(normalizeMalformedStrong(prepared))
  }, [content, enableHtmlPreview])
  const thetaMarked = useRef(false)
  const streamedThisMountRef = useRef(Boolean(isStreaming))
  if (isStreaming) streamedThisMountRef.current = true

  useEffect(() => {
    thetaMarked.current = false
  }, [messageId])

  useEffect(() => {
    // The mark is unconditional so `ttft_render_ms` (how long the UI lags
    // behind the first token) reaches analytics in shipped builds; only the
    // developer console table stays behind the dev gate.
    if (content.length > 0 && !thetaMarked.current) {
      thetaMarked.current = true
      ttftMark('thetaFirstRender')
      if (ttftEnabled()) ttftReport('first-visible-render')
    }
  }, [content, messageId])

  const mermaidConfig = useMemo(
    () =>
      messageId
        ? {
            errorComponent: (props: MermaidErrorComponentProps) => (
              <MermaidError messageId={messageId} {...props} />
            ),
          }
        : {},
    [messageId]
  )

  // Props for the nested renderer that delegates non-HTML code blocks back to
  // streamdown so mermaid / syntax highlighting behave exactly as before.
  // Memoised so streamdown's `Block` sees one stable `components` identity.
  const delegateComponents = useMemo<Components>(
    () => ({ ...(components ?? {}), pre: UnmemoizedCodePre }),
    [components]
  )
  const delegateProps = useMemo(
    () => ({
      animate: false as const,
      linkSafety: { enabled: false },
      remarkPlugins: REMARK_PLUGINS,
      rehypePlugins: REHYPE_PLUGINS,
      plugins: STREAMDOWN_PLUGINS,
      controls: STREAMDOWN_CONTROLS,
      mermaid: mermaidConfig,
      components: delegateComponents,
    }),
    [delegateComponents, mermaidConfig]
  )

  const mergedComponents = useMemo<Components | undefined>(() => {
    if (!enableHtmlPreview) return components

    const LinkRenderer: Components['a'] = ({
      className: linkClassName,
      ...props
    }) => (
      <a
        {...props}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'text-blue-600 underline decoration-blue-500/40 underline-offset-2 hover:decoration-blue-600 focus-visible:decoration-blue-600 dark:text-blue-400 dark:hover:decoration-blue-400',
          linkClassName
        )}
      />
    )

    const CodeRenderer: Components['code'] = ({
      node,
      className: codeClassName,
      children,
      ...props
    }) => {
      const position = node?.position
      const isInline = position
        ? position.start?.line === position.end?.line
        : false

      if (isInline) {
        return (
          <code
            className={cn(
              'rounded bg-muted px-1.5 py-0.5 font-mono text-sm',
              codeClassName
            )}
            data-streamdown="inline-code"
            {...props}
          >
            {children}
          </code>
        )
      }

      const match =
        typeof codeClassName === 'string'
          ? codeClassName.match(/language-([^\s]+)/)
          : null
      const language = (match?.[1] ?? '').toLowerCase()
      const codeText = extractCodeText(children)

      if (HTML_LANGUAGES.has(language)) {
        // `streaming` arrives through context: keeping it out of this closure
        // is what lets `CodeRenderer` keep one identity for the whole message.
        return <ArtifactTrigger code={codeText} />
      }

      // Delegate every other code block (incl. mermaid) to streamdown.
      //
      // The fence is rebuilt from the language alone, which drops the info
      // string — and with it the filename the model gave the file. Recover it
      // from the hast node before delegating and publish it on a wrapper, so
      // the download handler can save `styles.css` instead of `file.css`
      // (issue #255).
      const fileName = resolveCodeBlockFileName({
        meta: (node?.data as { meta?: string } | undefined)?.meta,
        code: codeText,
        language,
      })
      const fence = makeFence(codeText)
      const reconstructed = `${fence}${match?.[1] ?? ''}\n${codeText}\n${fence}`
      return (
        <div data-code-filename={fileName ?? undefined}>
          <Streamdown {...delegateProps}>{reconstructed}</Streamdown>
        </div>
      )
    }

    return { a: LinkRenderer, code: CodeRenderer, ...(components ?? {}) }
  }, [enableHtmlPreview, components, delegateProps])

  const renderers = useMemo(
    () =>
      tasks ? { input: ChatTaskInput, ...mergedComponents } : mergedComponents,
    [tasks, mergedComponents]
  )

  if (
    content.length > 0 &&
    content.length < 32 &&
    !components &&
    !MARKDOWN_SYNTAX.test(content)
  ) {
    return (
      <div
        dir="auto"
        className={cn(
          'markdown wrap-break-word select-text whitespace-pre-wrap',
          isUser && 'is-user',
          className
        )}
      >
        {content}
      </div>
    )
  }

  // Render the markdown content
  return (
    <div
      dir="auto"
      className={cn(
        'markdown wrap-break-word select-text',
        isUser && 'is-user',
        className
      )}
    >
      <ChatTaskScope.Provider value={tasks ? taskScope : undefined}>
        <ArtifactStreamingProvider value={!!isStreaming}>
          <Streamdown
            // Streamdown's entrance animation restarts as fenced code blocks
            // grow token-by-token. That repeatedly translates the whole block
            // and fights the chat's stick-to-bottom scroll, producing a visible
            // jump. The stream itself is already the motion cue; animate only a
            // completed, static message.
            // Never replay the entrance animation when a live response flips to
            // ready. Re-animating the already painted tree fades the entire
            // answer toward white for a frame and looks like a page reload.
            animate={
              !isStreaming &&
              !streamedThisMountRef.current &&
              (isAnimating ?? true)
            }
            animationDuration={180}
            linkSafety={{
              enabled: false,
            }}
            className={cn(
              'size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
              className
            )}
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
            components={renderers}
            BlockComponent={tasks ? ChatTaskMarkdownBlock : undefined}
            plugins={STREAMDOWN_PLUGINS}
            controls={STREAMDOWN_CONTROLS}
            mermaid={mermaidConfig}
          >
            {normalizedContent}
          </Streamdown>
        </ArtifactStreamingProvider>
      </ChatTaskScope.Provider>
    </div>
  )
}
export const RenderMarkdown = memo(
  RenderMarkdownComponent,
  (prevProps, nextProps) =>
    prevProps.taskScope?.threadId === nextProps.taskScope?.threadId &&
    prevProps.taskScope?.part === nextProps.taskScope?.part &&
    prevProps.fileLinks === nextProps.fileLinks &&
    prevProps.content === nextProps.content &&
    prevProps.components === nextProps.components &&
    prevProps.enableHtmlPreview === nextProps.enableHtmlPreview &&
    prevProps.allowRawHtml === nextProps.allowRawHtml &&
    prevProps.isAnimating === nextProps.isAnimating &&
    // With HTML preview on, re-render on streaming→done to drop the loader.
    (!nextProps.enableHtmlPreview ||
      prevProps.isStreaming === nextProps.isStreaming)
)
