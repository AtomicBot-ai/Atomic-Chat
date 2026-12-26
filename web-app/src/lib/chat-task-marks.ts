import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { localStorageKey } from '@/constants/localStorage'

// Keep only overrides, in separate entries so other chat windows can write
// their own threads independently. Temporary chats never touch storage.
function storageKey(threadId: string) {
  return localStorageKey.chatTaskPrefix + threadId
}

export function readTaskMarks(threadId: string): Record<string, boolean> {
  if (threadId === TEMPORARY_CHAT_ID) return {}
  try {
    const marks = JSON.parse(localStorage.getItem(storageKey(threadId)) ?? '{}')
    if (marks && typeof marks === 'object' && !Array.isArray(marks))
      return marks
  } catch {
    // The checkbox remains usable if storage is unavailable.
  }
  return {}
}

export function saveTaskMarks(
  threadId: string,
  marks: Record<string, boolean>
) {
  if (threadId === TEMPORARY_CHAT_ID) return
  try {
    const key = storageKey(threadId)
    if (Object.keys(marks).length)
      localStorage.setItem(key, JSON.stringify(marks))
    else localStorage.removeItem(key)
  } catch {
    // Keep in-memory changes even when local storage is full.
  }
}
