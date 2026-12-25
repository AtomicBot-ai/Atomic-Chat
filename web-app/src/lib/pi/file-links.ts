import { completedFileOperation } from './file-results'
import type { UIMessage } from 'ai'
import type { PhrasingContent, Root } from 'mdast'
import type { VFile } from 'vfile'
import { SKIP, visit } from 'unist-util-visit'
import { listAgentWorkspace } from '@/services/agent/tauri'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import type { AgentWorkspace } from '@/hooks/useAgentMode'
import { agentFileHref, resolveWorkspaceFile } from '../agent-file-links'
import {
  agentPathBasename,
  isAbsoluteAgentPath,
  isWindowsAgentPath,
  workspacePathKey,
} from '../agent-path'

export type AgentFiles = {
  threadId: string
  workspace?: AgentWorkspace
  docked: boolean
}
type WorkspaceFile = NonNullable<ReturnType<typeof resolveWorkspaceFile>>

export async function openLinkedFile(
  { threadId, docked }: AgentFiles,
  file: WorkspaceFile
) {
  const preview = useWorkspacePreviewStore.getState()
  if (preview.threadId !== threadId) return
  preview.openFile(file)
  if (
    !docked ||
    preview.panel === 'files' ||
    useWorkspacePreviewStore.getState() === preview
  )
    return

  // Keep the preview usable if the parent is unreadable or the file disappeared.
  // Never reopen the tree over a more recent click or another conversation.
  const opened = useWorkspacePreviewStore.getState()
  const settings = useRunSettingsPanel.getState()
  const { relativePath } = file
  const selected = workspacePathKey(file.rootPath, relativePath)
  const parent = relativePath.split('/').slice(0, -1).join('/')
  try {
    const entries = await listAgentWorkspace({
      ...file,
      relativePath: parent || undefined,
    })
    if (
      useWorkspacePreviewStore.getState() !== opened ||
      useRunSettingsPanel.getState() !== settings ||
      !entries.some(
        (entry) =>
          entry.kind === 'file' &&
          workspacePathKey(file.rootPath, entry.path) === selected
      )
    )
      return
    settings.close()
    opened.setPanel('files', true)
  } catch {
    // Listing a folder may require more permissions than reading the file.
  }
}

function workspaceHref(file: WorkspaceFile) {
  const separator = file.rootPath.includes('\\') ? '\\' : '/'
  return agentFileHref(
    file.rootPath.replace(/[\\/]$/, '') +
      separator +
      file.relativePath.replaceAll('/', separator)
  )
}

// Accept local file URLs without granting file: navigation to the webview.
// Keep the original path until the workspace check so ".." is never normalized away.
function localHref(url: string, workspace?: AgentWorkspace) {
  const fileUrl = /^file:/i.test(url)
  const network = url.startsWith('//')
  if (fileUrl) {
    const path = url.slice(5).replaceAll('\\', '/')
    if (/^\/\/[a-z]:\//i.test(path)) url = path.slice(2)
    else if (/^\/\/(?:localhost)?\/(?!\/)/i.test(path))
      url = path.replace(/^\/\/(?:localhost)?/i, '')
    else if (/^\/\/[^/]+\//.test(path)) url = path.replaceAll('/', '\\')
    else if (/^\/(?!\/)/.test(path)) url = path
    else return agentFileHref('')
  } else if (url.startsWith('\\')) {
    // CommonMark unescapes the leading pair of backslashes on UNC paths.
    if (!url.startsWith('\\\\')) url = '\\' + url
    if (!isWindowsAgentPath(url)) return agentFileHref('')
  } else if (
    url.startsWith('#') ||
    (!isAbsoluteAgentPath(url) && /^[a-z][\w+.-]*:/i.test(url))
  )
    return

  try {
    // A verbatim prefix has a literal question mark, not a query string.
    const raw = url.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
    // A native directory may contain '#' (e.g. C#\guide.md). Keep URL
    // fragments and queries out of file: destinations as before.
    const windows =
      !fileUrl &&
      (isWindowsAgentPath(raw) ||
        network ||
        (!isAbsoluteAgentPath(raw) &&
          isWindowsAgentPath(workspace?.primaryRoot?.path ?? '')))
    const decoded = decodeURIComponent(
      windows && raw.includes('\\')
        ? raw.replace(/[?#][^\\/]*$/, '')
        : raw.split(/[?#]/)[0]
    )
    // Drop editor line/column suffixes before checking workspace boundaries.
    const path = windows ? decoded.replace(/:\d+(?::\d+)?$/, '') : decoded
    if (path.startsWith('\\\\') && !isWindowsAgentPath(path))
      return agentFileHref('')
    const file = resolveWorkspaceFile(path, workspace)
    if (file) {
      // Only a matching attached share can override a protocol-relative URL.
      if (network && !isWindowsAgentPath(file.rootPath)) return
      return workspaceHref(file)
    }
  } catch {
    // Invalid percent escapes cannot be interpreted as native paths.
  }
  if (!network) return agentFileHref('')
}

// Streamdown caches processors by plugin name and serialized options.
// Include only the paths in the key, never tool payloads or file contents.
export function agentFileLinks(
  parts: UIMessage['parts'],
  workspace?: AgentWorkspace
): [typeof remarkAgentFiles, FileOptions] {
  const paths: string[] = []
  for (const part of parts) {
    const operation = completedFileOperation(part)
    if (operation) paths.push(operation.path)
  }
  return [remarkAgentFiles, { paths, workspace }]
}

type FileOptions = { paths: string[]; workspace?: AgentWorkspace }

// CommonMark removes backslashes before punctuation, including the separator
// in C:\work\.config. Restore only destinations that match after unescaping.
function windowsDestination(parsed: string, raw?: string) {
  if (
    raw?.includes('\\') &&
    raw.replace(/\\([!-/:-@[-`{-~])/g, '$1') === parsed
  )
    return raw
  return parsed
}

// Resolve destinations before URL sanitization changes relative paths. Work
// on Markdown nodes so file names cannot introduce markup or rewrite code blocks.
function remarkAgentFiles({ paths, workspace }: FileOptions) {
  // A shared basename should never select whichever file was touched last.
  const names = new Map<string, string | null>()
  for (const path of paths) {
    const file = resolveWorkspaceFile(path, workspace)
    if (!file) continue
    const href = workspaceHref(file)
    for (const name of [path, file.relativePath, agentPathBasename(path)]) {
      names.set(name, names.has(name) && names.get(name) !== href ? null : href)
    }
  }
  const aliases = [...names.keys()]
    .filter((name) => names.get(name))
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  // CommonMark leaves links with unescaped spaces in text nodes. Consume the
  // entire link before looking for a tool filename inside its label.
  const literalLink = /(?<!!)\[([^[\]\n]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/gu
  const pattern = aliases.length
    ? new RegExp(
        literalLink.source +
          String.raw`|(?<![\p{L}\p{N}_.\\/-])(?:${aliases.join('|')})(?![\p{L}\p{N}_\\/-]|\.[\p{L}\p{N}])`,
        'gu'
      )
    : literalLink
  return (tree: Root, source: VFile) => {
    const windows =
      workspace &&
      [workspace.primaryRoot, ...workspace.externalRoots].some(
        (root) => root && isWindowsAgentPath(root.path)
      )
    const rawSource = (node: PhrasingContent) =>
      windows && node.position && typeof source.value === 'string'
        ? source.value.slice(
            node.position.start.offset,
            node.position.end.offset
          )
        : ''
    visit(tree, (node, index, parent) => {
      if (node.type === 'link' || node.type === 'definition') {
        const destination =
          node.type === 'link' && !node.title
            ? windowsDestination(
                node.url,
                /\]\(<?([^<>\n]+?)>?\)$/.exec(rawSource(node))?.[1]
              )
            : node.url
        node.url = localHref(destination, workspace) ?? node.url
        return SKIP
      }
      if (node.type === 'linkReference') return SKIP
      if (
        !parent ||
        index === undefined ||
        (node.type !== 'text' && node.type !== 'inlineCode')
      )
        return
      const value = node.value
      if (node.type === 'inlineCode' && !names.get(value)) return
      const originals = value.includes('](')
        ? rawSource(node).matchAll(literalLink)
        : undefined
      const children: PhrasingContent[] = []
      let start = 0
      for (const match of value.matchAll(pattern)) {
        const [, label, destination] = match
        const url = destination
          ? localHref(
              windowsDestination(destination, originals?.next().value?.[2]),
              workspace
            )
          : names.get(match[0])
        if (!url) continue
        const at = match.index!
        if (at > start)
          children.push({ type: 'text', value: value.slice(start, at) })
        children.push({
          type: 'link',
          url,
          children: [
            { type: 'text', value: label ?? agentPathBasename(match[0]) },
          ],
        })
        start = at + match[0].length
      }
      if (!children.length) return
      if (start < value.length)
        children.push({ type: 'text', value: value.slice(start) })
      parent.children.splice(index, 1, ...children)
      return [SKIP, index + children.length]
    })
  }
}
