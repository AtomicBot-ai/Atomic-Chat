import { createContext } from 'react'
import type { Root } from 'hast'
import { SKIP, visit } from 'unist-util-visit'

export type TaskScope = { threadId: string; part: string }
export const ChatTaskScope = createContext<TaskScope | undefined>(undefined)

export function annotateChatTasks() {
  return (tree: Root) => {
    visit(tree, 'element', (item) => {
      const offset = item.position?.start.offset
      if (item.tagName !== 'li' || offset === undefined) return

      // In a loose list GFM puts the checkbox inside the first paragraph.
      const first = item.children.find((child) => child.type === 'element')
      const checkbox = first?.tagName === 'p' ? first.children[0] : first
      if (
        checkbox?.type !== 'element' ||
        checkbox.tagName !== 'input' ||
        checkbox.properties.type !== 'checkbox' ||
        checkbox.position
      )
        return

      const label: string[] = []
      visit(first?.tagName === 'p' ? first : item, (node) => {
        if (
          node.type === 'element' &&
          (node.tagName === 'ol' || node.tagName === 'ul')
        )
          return SKIP
        if (node.type === 'text') label.push(node.value)
      })
      checkbox.properties.dataChatTaskOffset = offset
      checkbox.properties.ariaLabel = label.join('').trim() || undefined
    })
  }
}
