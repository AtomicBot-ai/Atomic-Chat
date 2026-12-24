import { homeFor, projectDestination, type ChatMode } from './navigation'

// The two start routes mount separate editors. Keep just the selection in
// memory for this navigation, never the text or files in browser history.
type Selection = {
  mode: ChatMode
  projectId?: string
  start: number
  end: number
  direction: HTMLTextAreaElement['selectionDirection']
  resume: boolean
}

let switching: Selection | undefined

export function enteringAgentFromComposer() {
  return switching?.mode === 'agent' && !switching.projectId && switching.resume
}

export function composerDestination(
  mode: ChatMode,
  input: HTMLTextAreaElement | null,
  view: 'new' | 'project',
  projectId?: string,
  resume = false
) {
  switching = {
    mode,
    projectId,
    start: input?.selectionStart ?? 0,
    end: input?.selectionEnd ?? 0,
    direction: input?.selectionDirection ?? 'none',
    resume,
  }
  return projectId
    ? projectDestination(projectId, mode, view === 'new' ? 'new' : undefined)
    : { to: homeFor(mode) }
}

export function takeSwitch(mode: ChatMode, projectId?: string) {
  const selection = switching
  switching = undefined
  if (selection?.mode === mode && selection.projectId === projectId)
    return selection
}
