import { useState, type FocusEvent } from 'react'

// Rows already expose the path on hover. Use one keyboard hint per pane,
// even when a folder contains thousands of files.
export function useWorkspacePathHint() {
  const [path, setPath] = useState('')
  return {
    events: {
      onFocusCapture(event: FocusEvent<HTMLElement>) {
        const target = event.target
        setPath(
          target.matches('[data-workspace-path]:focus-visible')
            ? target.title
            : ''
        )
      },
      onBlurCapture() {
        setPath('')
      },
    },
    hint: path && (
      <p
        className="max-h-24 shrink-0 overflow-y-auto px-4 py-1 text-xs text-muted-foreground select-text wrap-anywhere"
        dir="ltr"
      >
        {path}
      </p>
    ),
  }
}
