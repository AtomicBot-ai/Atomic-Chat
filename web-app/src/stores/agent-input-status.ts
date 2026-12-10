import { create } from 'zustand'
import { localStorageKey } from '@/constants/localStorage'
import { validQuestions, type Question } from '@/lib/pi/questions'

export type SavedQuestions = {
  kind: 'questions'
  id: string
  writtenAt?: number
  questions: Question[]
}
type AgentInput =
  | SavedQuestions
  | { kind: 'waiting'; requestId?: string }
  | { kind: 'dismissed'; at: number }
const prefix = localStorageKey.agentInputPrefix

function read(raw: string | null): AgentInput | undefined {
  if (!raw) return
  try {
    const value = JSON.parse(raw)
    if (value?.kind === 'waiting')
      return {
        kind: 'waiting',
        requestId:
          typeof value.requestId === 'string' ? value.requestId : undefined,
      }
    if (value?.kind === 'dismissed' && Number.isFinite(value.at)) return value
    if (
      value?.kind === 'questions' &&
      typeof value.id === 'string' &&
      (value.writtenAt === undefined || Number.isFinite(value.writtenAt)) &&
      validQuestions(value.questions, value.writtenAt === undefined ? 4 : 8)
    )
      return value
  } catch {
    // An unreadable record should not hide the rest of the sidebar.
  }
}

function restore() {
  const records: Record<string, AgentInput> = {}
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      const record = read(localStorage.getItem(key))
      if (record) records[key.slice(prefix.length)] = record
    }
  } catch {
    // The in-memory store also works when storage is unavailable.
  }
  return records
}

export const useAgentInputStatus = create(() => ({ records: restore() }))
export const savedAgentInput = (id: string) =>
  useAgentInputStatus.getState().records[id]

export function isInputWaiting(record?: AgentInput) {
  return !!record && record.kind !== 'dismissed'
}

function display(id: string, record?: AgentInput) {
  useAgentInputStatus.setState((state) => {
    if (!record && !state.records[id]) return state
    const records = { ...state.records }
    if (record) records[id] = record
    else delete records[id]
    return { records }
  })
}

export function setAgentInputStatus(id: string, record?: AgentInput) {
  display(id, record)
  try {
    if (record) localStorage.setItem(prefix + id, JSON.stringify(record))
    else localStorage.removeItem(prefix + id)
  } catch {
    // Keep the live status if persistence is unavailable.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return
    if (event.key === null) useAgentInputStatus.setState({ records: restore() })
    else if (event.key.startsWith(prefix))
      display(
        event.key.slice(prefix.length),
        read(localStorage.getItem(event.key))
      )
  })
}
