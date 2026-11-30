import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import register from '../../../../src-tauri/src/core/pi_agent/extension/atomic-approval'

let scratch: string
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'atomic-pi-settings-'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

it('applies the assistant prompt and sampling to the provider payload while preserving pi tools and streaming', () => {
  const file = join(scratch, 'integrations.json')
  writeFileSync(
    file,
    JSON.stringify({
      skills: [],
      tools: [],
      assistantInstructions: 'Use the project glossary.',
      sampling: { temperature: 0, top_p: 0.9, top_k: 25, repeat_penalty: 1.12 },
      reasoningFields: {
        off: { chat_template_kwargs: { enable_thinking: false } },
        medium: { reasoning_budget_tokens: 1024 },
      },
    })
  )
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', file)
  const on = vi.fn()
  const getThinkingLevel = vi.fn(() => 'off')
  register({
    on,
    getThinkingLevel,
    registerTool: vi.fn(),
  } as unknown as Parameters<typeof register>[0])
  const hook = (name: string) =>
    on.mock.calls.find(([event]) => event === name)![1]
  const prompt = hook('before_agent_start')({
    systemPrompt: 'pi system',
  }).systemPrompt
  expect(prompt).toContain('pi system')
  expect(prompt).toContain('Use the project glossary.')
  expect(prompt).toContain('use ls on the requested path')
  const payload = {
    model: 'test',
    stream: true,
    temperature: 1,
    chat_template_kwargs: { enable_thinking: true, language: 'en' },
    messages: [{ role: 'user', content: 'Read' }],
    tools: [{ name: 'read' }],
  }
  expect(hook('before_provider_request')({ payload })).toEqual({
    ...payload,
    temperature: 0,
    top_p: 0.9,
    top_k: 25,
    repeat_penalty: 1.12,
    chat_template_kwargs: { enable_thinking: false, language: 'en' },
  })
  getThinkingLevel.mockReturnValue('medium')
  expect(hook('before_provider_request')({ payload })).toMatchObject({
    chat_template_kwargs: payload.chat_template_kwargs,
    reasoning_budget_tokens: 1024,
  })
})

it('requires approval to list a local folder in a restricted session', async () => {
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', '')
  const on = vi.fn()
  register({ on } as unknown as Parameters<typeof register>[0])
  const toolCall = on.mock.calls.find(([event]) => event === 'tool_call')![1]
  const select = vi
    .fn()
    .mockResolvedValueOnce('Deny')
    .mockResolvedValueOnce('Allow')
  const ctx = { cwd: '/workspace', hasUI: true, ui: { select } }
  const event = { toolName: 'ls', input: { path: '~/Desktop' } }
  expect(await toolCall(event, ctx)).toMatchObject({ block: true })
  expect(await toolCall(event, ctx)).toBeUndefined()
  expect(JSON.parse(select.mock.calls[0][0])).toMatchObject({
    tool: 'ls',
    input: event.input,
  })
})
