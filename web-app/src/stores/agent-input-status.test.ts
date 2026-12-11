import { afterEach, expect, it, vi } from 'vitest'
import { localStorageKey } from '@/constants/localStorage'

const prefix = localStorageKey.agentInputPrefix
afterEach(() => {
  for (const id of ['task', 'other', 'invalid'])
    localStorage.removeItem(prefix + id)
})

it('restores background badges on startup and keeps answered tasks clear on the next launch', async () => {
  const { setAgentInputStatus } = await import('./agent-input-status')
  const request = {
    kind: 'questions' as const,
    id: 'request',
    questions: [{ question: 'Where?', options: ['Desktop', 'Mobile'] }],
  }
  setAgentInputStatus('task', request)
  setAgentInputStatus('other', { kind: 'dismissed', at: 123 })
  localStorage.setItem(prefix + 'invalid', '{')
  vi.resetModules()
  const restored = await import('./agent-input-status')
  expect(restored.savedAgentInput('task')).toEqual(request)
  expect(restored.isInputWaiting(restored.savedAgentInput('other'))).toBe(false)
  expect(restored.savedAgentInput('invalid')).toBeUndefined()
  restored.setAgentInputStatus('task')
  vi.resetModules()
  const reopened = await import('./agent-input-status')
  expect(reopened.savedAgentInput('task')).toBeUndefined()
  expect(reopened.savedAgentInput('other')).toEqual({
    kind: 'dismissed',
    at: 123,
  })
})
