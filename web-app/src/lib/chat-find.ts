export const CHAT_FIND_LIMIT = 1000

const excluded = [
  'button',
  '[role=button]',
  'input',
  'textarea',
  '[contenteditable=true]',
  '[data-message-toolbar]',
  '[data-streamdown=code-block-header]',
  '[hidden]',
  '[aria-hidden=true]',
].join(',')

/** Map literal text matches back to ranges, including phrases split by emphasis. */
export function findChatRanges(root: HTMLElement, query: string): Range[] {
  if (!query.trim()) return []
  const escaped = query.slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(escaped, 'giu')
  const ranges: Range[] = []
  for (const section of root.querySelectorAll(
    '[data-message-id] [data-chat-selectable]'
  )) {
    if (section.closest(excluded)) continue
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT)
    const parts: Array<{ node: Text; start: number; end: number }> = []
    let text = ''
    let previous: Element | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      const value = node.textContent
      if (!parent || !value || parent.closest(excluded)) continue
      // Adjacent paragraphs and list items are separate lines, even when
      // Streamdown emits no whitespace between their DOM nodes.
      const block = parent.closest('p,li,pre,td,th,h1,h2,h3,h4,h5,h6')
      if (previous !== block && text) text += '\n'
      previous = block
      parts.push({
        node: node as Text,
        start: text.length,
        end: text.length + value.length,
      })
      text += value
    }
    // Both endpoints move forward, even in a long syntax-highlighted block.
    let index = 0
    for (const match of text.matchAll(regex)) {
      const start = match.index!
      const end = start + match[0].length
      while (parts[index].end <= start) index++
      const first = parts[index]
      while (parts[index].end < end) index++
      const last = parts[index]
      const range = document.createRange()
      range.setStart(first.node, start - first.start)
      range.setEnd(last.node, end - last.start)
      ranges.push(range)
      if (ranges.length >= CHAT_FIND_LIMIT) return ranges
    }
  }
  return ranges
}
