import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { create } from 'zustand'
import { localStorageKey } from '@/constants/localStorage'

export type ChatSide = 'left' | 'right'
type Split = Record<ChatSide, string>

export const otherChatSide = (side: ChatSide): ChatSide =>
  side === 'left' ? 'right' : 'left'

export const splitChatMediaQuery = '(min-width: 900px)'

export const readingPositions = new Map<string, number>()

function restoreTabIds(): string[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(localStorageKey.conversationTabs) ?? '[]'
    )
    return Array.isArray(saved)
      ? [
          ...new Set(
            saved.filter(
              (id): id is string =>
                typeof id === 'string' &&
                id.length > 0 &&
                id !== TEMPORARY_CHAT_ID
            )
          ),
        ]
      : []
  } catch {
    return []
  }
}

export const useConversationLayout = create<{
  ids: string[]
  split: Split | null
  focusedSide: ChatSide
  open: (id: string, agent?: boolean) => void
  close: (id: string) => void
  retain: (threads: Record<string, Thread>) => void
  reorder: (id: string, anchorId: string, after: boolean) => void
  move: (id: string, side: ChatSide, fallback?: string) => void
  clearTabs: () => void
  closeSplit: () => void
}>()((set) => ({
  ids: restoreTabIds(),
  split: null,
  focusedSide: 'left',
  open: (id, agent) =>
    set((state) => {
      if (!id || id === TEMPORARY_CHAT_ID) return state
      const ids = state.ids.includes(id) ? state.ids : [...state.ids, id]
      if (agent || !state.split) return state.ids === ids ? state : { ids }
      if (state.split.left === id) return { ids, focusedSide: 'left' }
      if (state.split.right === id) return { ids, focusedSide: 'right' }
      return { ids, split: { ...state.split, [state.focusedSide]: id } }
    }),
  close: (id) =>
    set((state) => ({
      ids: state.ids.filter((openId) => openId !== id),
      split:
        state.split && Object.values(state.split).includes(id)
          ? null
          : state.split,
    })),
  retain: (threads) =>
    set((state) => {
      const ids = state.ids.filter((id) => Object.hasOwn(threads, id))
      if (ids.length === state.ids.length) return state
      const { split } = state
      return {
        ids,
        split:
          split && threads[split.left] && threads[split.right] ? split : null,
      }
    }),
  reorder: (id, anchorId, after) =>
    set((state) => {
      const from = state.ids.indexOf(id)
      if (from === -1 || id === anchorId) return state
      const ids = state.ids.filter((openId) => openId !== id)
      const anchor = ids.indexOf(anchorId)
      if (anchor === -1) return state
      const to = anchor + Number(after)
      if (from === to) return state
      ids.splice(to, 0, id)
      return { ids }
    }),
  move: (id, side, fallback) =>
    set((state) => {
      const otherSide = otherChatSide(side)
      const other = state.split?.[otherSide]
      const companion = other === id ? state.split?.[side] : (other ?? fallback)
      if (!companion || companion === id) return state
      return {
        split:
          side === 'left'
            ? { left: id, right: companion }
            : { left: companion, right: id },
        focusedSide: side,
      }
    }),
  clearTabs: () => set({ ids: [], split: null, focusedSide: 'left' }),
  closeSplit: () => set({ split: null }),
}))

useConversationLayout.subscribe(({ ids }, previous) => {
  if (ids === previous.ids) return
  for (const id of readingPositions.keys())
    if (!ids.includes(id)) readingPositions.delete(id)
  try {
    localStorage.setItem(localStorageKey.conversationTabs, JSON.stringify(ids))
  } catch (error) {
    console.warn('Could not save open chat tabs', error)
  }
})
