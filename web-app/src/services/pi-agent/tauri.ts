import { Channel, invoke } from '@tauri-apps/api/core'
import type { MCPTool } from '@/types/completion'
import type { ThreadMessage } from '@janhq/core'
import type { Entry, PiEvent } from '@/lib/pi/protocol'

export type PiStart = {
  threadId: string
  packageIds?: string[]
  planMode?: boolean
  manualCompaction?: boolean
  scheduled?: boolean
  disableSkills?: boolean
  mutedSkills?: string[]
  cwd: string
  sessionFile?: string
  baseUrl: string
  apiKey: string
  model: string
  contextWindow: number
  maxOutputTokens?: number
  reasoning: boolean
  vision: boolean
  provider: string
  assistantInstructions?: string
  sampling?: Record<string, number>
  connectors: MCPTool[]
  localModel: boolean
  thinkingLevel?: string
  thinkingLevelMap?: Record<string, string | null>
  reasoningFields?: Record<string, Record<string, unknown>>
}

export function startPi(request: PiStart, receive: (event: PiEvent) => void) {
  const onEvent = new Channel<PiEvent>()
  onEvent.onmessage = receive
  return invoke<{ sessionFile: string; model: string }>('pi_agent_start', {
    request,
    onEvent,
  })
}
export const callPi = <T = unknown>(
  threadId: string,
  type: string,
  fields: Record<string, unknown> = {}
) => invoke<T>('pi_agent_call', {
  threadId,
  command: { ...fields, type },
  // Unlike prompt acknowledgement, compact waits for model generation.
  ...(type === 'compact' && { timeoutMs: 600_000 }),
})
export const replyPi = (
  threadId: string,
  id: string,
  result: { value?: string; confirmed?: boolean; cancelled?: boolean }
) =>
  invoke<void>('pi_agent_ui_respond', {
    threadId,
    response: { type: 'extension_ui_response', id, ...result },
  })
export const piStatus = () =>
  invoke<{ available: boolean; version: string }>('pi_agent_status')

export function splashAgentCapabilities(modelId: string) {
  return invoke<{
    tools: boolean
    reasoning: boolean
    vision: boolean
    contextPlan?: { maxCtx: number }
  }>('atomic_core_call', {
    method: 'GET',
    path: `/models/splash/${encodeURIComponent(modelId)}/capabilities`,
    body: null,
  })
}

export function attachPi(
  threadId: string,
  receive: (event: PiEvent) => void,
  sessionFile?: string
) {
  const onEvent = new Channel<PiEvent>()
  onEvent.onmessage = receive
  return invoke<boolean>('pi_agent_attach', { threadId, onEvent, sessionFile })
}

/** The effective window of the session the public API routes for this model and owner. */
export async function servedSessionWindow(
  baseUrl: string,
  apiKey: string | undefined,
  model: string,
  owner: string
) {
  const raw = await invoke<string>('get_local_http', {
    url: baseUrl + '/models',
    headers: apiKey ? { Authorization: 'Bearer ' + apiKey } : {},
    timeoutSecs: 5,
  })
  const { data } = JSON.parse(raw) as {
    data: { id: string; owned_by: string; context_length?: number }[]
  }
  const size = data.find(
    (entry) => entry.id === model && entry.owned_by === owner
  )?.context_length
  return size && Number.isSafeInteger(size) && size > 0 ? size : undefined
}

export const checkCloneReady = (threadId: string) =>
  invoke<void>('pi_agent_clone_snapshot', { threadId, checkOnly: true })

export const cloneSnapshot = (threadId: string) =>
  invoke<{ entries: Entry[]; revision: [string, string] }>(
    'pi_agent_clone_snapshot',
    { threadId, checkOnly: false }
  )

export const persistAgentClone = (
  threadId: string,
  revision: [string, string],
  title: string,
  messages: ThreadMessage[]
) =>
  invoke<Thread>('pi_agent_clone_task', { threadId, revision, title, messages })
