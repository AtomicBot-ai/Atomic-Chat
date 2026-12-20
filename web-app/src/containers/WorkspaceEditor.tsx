import { useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  readAgentWorkspaceText,
  saveAgentWorkspaceText,
} from '@/services/agent/tauri'
import {
  useWorkspacePreviewStore,
  type WorkspaceFilePreviewTab,
} from '@/stores/workspace-preview-store'

function changes(original: string, text: string) {
  const before = original.split('\n')
  const after = text.split('\n')
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  while (
    before.length > start &&
    after.length > start &&
    before.at(-1) === after.at(-1)
  ) {
    before.pop()
    after.pop()
  }
  return [
    '@@ Line ' + (start + 1) + ' @@',
    ...before.slice(start).map((line) => '- ' + line),
    ...after.slice(start).map((line) => '+ ' + line),
  ].join('\n')
}

export function WorkspaceEditor({
  tab,
  children,
}: {
  tab: WorkspaceFilePreviewTab
  children: ReactNode
}) {
  const { rootId, rootPath, relativePath, draft } = tab
  const request = { rootId, rootPath, relativePath }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [compare, setCompare] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [query, setQuery] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const dirty = draft && draft.original !== draft.text

  function update(next?: WorkspaceFilePreviewTab['draft']) {
    useWorkspacePreviewStore.setState(({ tabs }) => ({
      tabs: tabs.map((item) => (item === tab ? { ...tab, draft: next } : item)),
    }))
  }

  async function editOrSave() {
    if (busy) return
    setDiscarding(false)
    setBusy(true)
    setError('')
    try {
      if (!draft) {
        const { content, truncated } = await readAgentWorkspaceText({
          ...request,
          maxBytes: 1048576,
        })
        if (
          truncated ||
          content.includes('\0') ||
          /\r(?!\n)/.test(content) ||
          (/\r\n/.test(content) && /(^|[^\r])\n/.test(content))
        ) {
          throw new Error(
            'Editing requires a text file up to 1 MiB with consistent line endings.'
          )
        }
        update({ original: content, text: content })
      } else if (
        await saveAgentWorkspaceText(request, draft.original, draft.text)
      ) {
        update({ original: draft.text, text: draft.text })
        setCompare(false)
      }
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }

  function find() {
    const field = editor.current
    if (!field || !query) return
    let index = field.value.indexOf(query, field.selectionEnd)
    if (index < 0) index = field.value.indexOf(query)
    setError(index < 0 ? 'No match' : '')
    if (index < 0) return
    field.focus()
    field.setSelectionRange(index, index + query.length)
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b p-1">
        <Button
          size="sm"
          disabled={busy || (!!draft && !dirty)}
          onClick={editOrSave}
        >
          {draft ? 'Save' : 'Edit'}
        </Button>
        {draft && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!dirty || busy}
              onClick={() => setCompare(!compare)}
            >
              {compare ? 'Editor' : 'Changes'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (dirty && !discarding) {
                  setDiscarding(true)
                  return
                }
                setDiscarding(false)
                update()
                setCompare(false)
                setError('')
              }}
            >
              {dirty ? (discarding ? 'Confirm discard' : 'Discard') : 'Preview'}
            </Button>
            {!compare && (
              <>
                <input
                  aria-label="Find in file"
                  placeholder="Find in file"
                  className="w-28 border p-1 text-sm"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') find()
                  }}
                />
                <Button size="sm" variant="ghost" onClick={find}>
                  Next
                </Button>
              </>
            )}
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="p-2 text-sm">
          {error}
        </p>
      )}
      {!draft ? (
        <div className="min-h-0 flex-1">{children}</div>
      ) : compare ? (
        <pre className="flex-1 overflow-auto p-3 text-sm">
          {changes(draft.original, draft.text)}
        </pre>
      ) : (
        <textarea
          ref={editor}
          aria-label={relativePath}
          spellCheck={false}
          wrap="off"
          className="min-h-0 flex-1 resize-none bg-background p-3 font-mono text-sm"
          readOnly={busy}
          value={draft.text}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
              e.preventDefault()
              if (dirty) void editOrSave()
            }
          }}
          onChange={(e) => {
            setDiscarding(false)
            const value = e.target.value
            update({
              ...draft,
              text: draft.original.includes('\r\n')
                ? value.replaceAll('\n', '\r\n')
                : value,
            })
          }}
        />
      )}
    </div>
  )
}
