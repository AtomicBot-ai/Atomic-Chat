import type { UIMessage } from 'ai'
import type { AttachmentPreviewSource } from '@/containers/AttachmentPreviewDialog'
import type { AgentWorkspace } from '@/hooks/useAgentMode'
import { agentFilePathFromHref } from './agent-file-links'
import { agentPathBasename, isAbsoluteAgentPath } from './agent-path'
import { classifyAttachmentPreview } from './attachment-preview'
import {
  extensionForLanguage,
  fileNameExtension,
  resolveCodeBlockFileName,
  toDownloadFileName,
} from './codeBlockFilename'
import { messageAttachments } from './message-attachments'

export type ChatResource = AttachmentPreviewSource & {
  id: string
  kind: 'image' | 'code' | 'file'
  code?: string
  language?: string
  externalUrl?: string
}
export type ChatResources = { results: ChatResource[]; inputs: ChatResource[] }

function file(source: AttachmentPreviewSource, id: string): ChatResource {
  const image =
    classifyAttachmentPreview(source.name, source.fileType, source.mimeType) ===
    'image'
  return { ...source, id, kind: image ? 'image' : 'file' }
}

// Keep assistant-supplied paths on the same scoped IPC as the file tree.
// Only a user's own attachments can go directly to the local file reader.
function workspaceFile(
  path: string,
  workspace?: AgentWorkspace,
  label?: string
) {
  if (!workspace || !path || path.includes('\0')) return
  const normalized = path.replaceAll('\\', '/')
  const root = isAbsoluteAgentPath(path)
    ? [workspace.primaryRoot, ...workspace.externalRoots].find(
        (candidate) =>
          candidate &&
          normalized.startsWith(
            candidate.path.replaceAll('\\', '/').replace(/\/$/, '') + '/'
          )
      )
    : workspace.primaryRoot
  if (!root) return
  const base = root.path.replaceAll('\\', '/').replace(/\/$/, '')
  const relativePath = (
    isAbsoluteAgentPath(path) ? normalized.slice(base.length + 1) : normalized
  )
    .split('/')
    .filter((segment) => segment && segment !== '.')
    .join('/')
  if (!relativePath || relativePath.split('/').includes('..')) return
  return file(
    {
      name: label || agentPathBasename(relativePath),
      fileType: fileNameExtension(relativePath),
      workspace: { rootId: root.rootId, rootPath: root.path, relativePath },
    },
    `workspace:${root.rootId}:${relativePath}`
  )
}

function linkedFile(href: string, label?: string, workspace?: AgentWorkspace) {
  const local = agentFilePathFromHref(href)
  if (local || isAbsoluteAgentPath(href))
    return workspaceFile(local || href, workspace, label)
  if (!/^https?:\/\//i.test(href)) return
  try {
    const url = new URL(href)
    if (url.username || url.password || url.hostname === 'atomic.local') return
    const name = decodeURIComponent(url.pathname.split('/').at(-1) || '')
    const fileType = fileNameExtension(name)
    if (
      classifyAttachmentPreview(name) === 'unsupported' &&
      !['zip', 'doc', 'ppt'].includes(fileType)
    )
      return
    return {
      ...file({ name: label || name, fileType }, url.href),
      externalUrl: url.href,
    }
  } catch {
    return
  }
}

// Scan in display order. A still-open fence owns the rest of the stream,
// including any Markdown links in the example being generated.
function* textResults(text: string, id: string, workspace?: AgentWorkspace) {
  let fence: { marker: string; info: string; start: number } | undefined
  let number = 0
  if (!text.includes('```') && !text.includes('~~~') && !text.includes(']('))
    return
  const lines = text.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (!marker || !marker[1].startsWith(fence.marker) || marker[2].trim())
        continue
      const code = lines.slice(fence.start, index).join('\n')
      const [language, ...meta] = (fence.info || 'text').split(/\s+/)
      const name = resolveCodeBlockFileName({
        language,
        meta: meta.join(' '),
        code,
      })
      fence = undefined
      if (code.trim()) {
        yield {
          id: `${id}:code:${++number}`,
          kind: 'code' as const,
          name: toDownloadFileName(
            name,
            extensionForLanguage(language),
            `snippet-${number}`
          ),
          language,
          code,
        }
      }
    } else if (marker) {
      fence = { marker: marker[1], info: marker[2].trim(), start: index + 1 }
    } else if (line.includes('](')) {
      for (const match of line.matchAll(
        /`[^`]*`|\[([^[\]]*)\]\(([^\s)]+)\)/g
      )) {
        if (!match[2]) continue
        const resource = linkedFile(match[2], match[1].trim(), workspace)
        if (resource) yield resource
      }
    }
  }
}

function* messageResources(message: UIMessage, workspace?: AgentWorkspace) {
  const user = message.role === 'user'
  for (const [index, part] of message.parts.entries()) {
    if (!part) continue
    const id = `${message.role}:${message.id}:${index}`
    if (part.type === 'file') {
      const { url, mediaType, filename } = part
      if (/^(blob:|data:(image|audio|video)\/)/i.test(url)) {
        yield file({ name: filename || '', mimeType: mediaType, url }, id)
      } else if (user && isAbsoluteAgentPath(url)) {
        yield file(
          {
            name: filename || agentPathBasename(url),
            mimeType: mediaType,
            path: url,
          },
          url
        )
      } else {
        const resource = linkedFile(url, filename, workspace)
        if (resource)
          yield user ? { ...resource, id: `input:${resource.id}` } : resource
      }
    } else if (!user && part.type === 'text') {
      yield* textResults(part.text, id, workspace)
    } else if (
      !user &&
      'state' in part &&
      part.state === 'output-available' &&
      /^tool-(?:os\.fs\.)?(write|edit|patch)$/.test(part.type)
    ) {
      const output = part.output as
        | { ok?: boolean; error?: unknown; isError?: boolean }
        | undefined
      if (output?.ok === false || output?.error || output?.isError) continue
      const path = (part.input as { path?: unknown })?.path
      if (typeof path !== 'string') continue
      const resource = workspaceFile(path, workspace)
      if (resource) yield resource
    }
  }
  if (user) {
    for (const source of messageAttachments(message.metadata)) {
      if (source.path) yield file(source, source.path)
    }
  }
}

// Reuse completed turns while another message streams. Stable sources also
// prevent the mounted attachment viewer from rereading a file on every token.
const cache = new WeakMap<
  UIMessage,
  { workspace?: AgentWorkspace; items: ChatResource[] }
>()
export function collectChatResources(
  messages: readonly UIMessage[],
  workspace?: AgentWorkspace
): ChatResources {
  const results = new Map<string, ChatResource>()
  const inputs = new Map<string, ChatResource>()
  for (const message of messages) {
    if (message.role === 'system') continue
    const target = message.role === 'user' ? inputs : results
    let entry = cache.get(message)
    if (!entry || entry.workspace !== workspace) {
      entry = { workspace, items: [...messageResources(message, workspace)] }
      cache.set(message, entry)
    }
    for (const item of entry.items) target.set(item.url || item.id, item)
  }
  return { results: [...results.values()], inputs: [...inputs.values()] }
}
