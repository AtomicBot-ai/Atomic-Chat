import { shiftWorkspaceColumn } from '../workspace-sidebar-motion'
import { homeFor, projectDestination, type ChatMode } from './navigation'

// The routes mount separate editors. Carry only presentation values and the
// selection through navigation. Never put draft text or files in history.
type Selection = {
  mode: ChatMode
  projectId?: string
  start: number
  end: number
  direction: HTMLTextAreaElement['selectionDirection']
  resume: boolean
  motion?: ReturnType<typeof captureSwitch>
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
    motion: input ? captureSwitch(input) : undefined,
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

// Read the current frame so reversing a switch can start partway through it.
const layers = [
  '.home-title-line:first-child',
  '.home-title-line:last-child',
  '.home-placeholder > span:first-child',
  '.home-placeholder > span:last-child',
  '.agent-start-actions',
  '.home-mode-control',
]

function switchRoot(input: HTMLTextAreaElement) {
  return input.closest('.chat-start') ?? input.closest('[data-composer-anchor]')
}

function columnCenter(root: Element) {
  const box = root.querySelector('.chat-start-column')?.getBoundingClientRect()
  return box && box.left + box.width / 2
}

function captureSwitch(input: HTMLTextAreaElement) {
  const root = switchRoot(input)
  if (!root || !input.animate) return
  const positions = layers.map((selector) => {
    const node = root.querySelector(selector)
    if (!node) return
    const pseudoElement =
      selector === '.home-mode-control' ? '::before' : undefined
    const { transform, opacity } = getComputedStyle(node, pseudoElement)
    return { selector, pseudoElement, transform, opacity }
  })
  return {
    positions,
    center: columnCenter(root),
    count: root.querySelector('.current-tool-count')?.textContent,
  }
}

export function animateSwitch(
  input: HTMLTextAreaElement,
  selection: Selection
) {
  const root = switchRoot(input)
  if (!root || !selection.motion) return
  // Leaving an open Files panel gives the next route a wider column.
  const column = root.querySelector<HTMLElement>('.chat-start-column')
  const center = columnCenter(root)
  if (column && center !== undefined && selection.motion.center !== undefined) {
    const delta = selection.motion.center - center
    if (Math.abs(delta) > 0.5) shiftWorkspaceColumn(column, delta)
  }
  const timing = { duration: 290, easing: 'cubic-bezier(.29,.04,.32,1)' }
  for (const layer of selection.motion.positions) {
    if (!layer) continue
    const { selector, pseudoElement, transform, opacity } = layer
    const node = root.querySelector(selector)
    if (!node) continue
    node.animate([{ transform, opacity, visibility: 'visible', offset: 0 }], {
      ...timing,
      pseudoElement,
    })
  }
  // The puzzle stays anchored while the count changes. Never mount a
  // second tools menu or give outgoing controls a second tab stop.
  const offset = selection.mode === 'agent' ? 8 : -8
  const previous = root.querySelector<HTMLElement>('.previous-tool-count')
  const current = root.querySelector('.current-tool-count')
  const countChanged = selection.motion.count !== current?.textContent
  if (previous && countChanged && selection.motion.count) {
    previous.dataset.count = selection.motion.count
    previous.animate(
      [
        { opacity: 1, translate: '0 0' },
        { opacity: 0, translate: `0 ${-offset}px` },
      ],
      timing
    )
  }
  const incoming = [
    { opacity: 0, translate: `0 ${offset}px` },
    { opacity: 1, translate: '0 0' },
  ]
  if (countChanged) current?.animate(incoming, timing)
  for (const node of root.querySelectorAll(
    '[data-mode-chips], [data-composer-variant="compact"] .home-actions > div:first-child > button > svg'
  )) {
    node.animate(incoming, timing)
  }
}
