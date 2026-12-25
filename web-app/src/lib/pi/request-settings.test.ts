import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import register, {
  scopedCommand,
} from '../../../../src-tauri/src/core/pi_agent/extension/atomic-approval'

let scratch: string
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'atomic-pi-settings-'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

it('runs scheduled tasks once with execution guidance and no scheduling tool', () => {
  const file = join(scratch, 'integrations.json')
  writeFileSync(
    file,
    JSON.stringify({
      scheduled: true,
      skills: [],
      tools: [],
      activeTools: ['read', 'bash'],
      assistantInstructions: 'Use plain language.',
    })
  )
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', file)
  const on = vi.fn()
  const registerTool = vi.fn()
  register({ on, registerTool } as unknown as Parameters<typeof register>[0])
  const start = on.mock.calls.find(
    ([name]) => name === 'before_agent_start'
  )![1]
  const { systemPrompt } = start({
    systemPrompt: 'base',
    prompt: 'Every hour send a report',
  })
  expect(systemPrompt).toContain('ONE occurrence')
  expect(systemPrompt).toContain('Markdown links with descriptive labels')
  expect(systemPrompt).toContain('Use plain language.')
  expect(systemPrompt).not.toContain('schedule_task')
  expect(registerTool.mock.calls.map(([tool]) => tool.name)).not.toContain(
    'schedule_task'
  )
})

it('preloads scheduling only for a matching agent turn and passes the draft receipt through Pi', async () => {
  const file = join(scratch, 'integrations.json')
  const guidance = 'Fixture for the built-in scheduling skill'
  writeFileSync(
    file,
    JSON.stringify({
      skills: [{ name: 'schedule-task', path: 'fixture', guidance }],
      tools: [],
      activeTools: ['schedule_task', 'ask_user', 'read'],
    })
  )
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', file)
  const on = vi.fn()
  const registerTool = vi.fn()
  register({ on, registerTool } as unknown as Parameters<typeof register>[0])
  const system = (prompt: string) =>
    on.mock.calls
      .filter(([name]) => name === 'before_agent_start')
      .reduce(
        (systemPrompt, [, hook]) =>
          hook({ prompt, systemPrompt })?.systemPrompt ?? systemPrompt,
        'base'
      )
  expect(system('Делай такую сводку по пятницам в 12:00')).toContain(guidance)
  expect(system('Send me the same report every Friday')).toContain(guidance)
  expect(system('Explain how cron runs every hour')).not.toContain(guidance)
  expect(system('Update every file')).not.toContain(guidance)
  expect(system('Проверь каждый файл')).not.toContain(guidance)
  const tool = registerTool.mock.calls.find(
    ([t]) => t.name === 'schedule_task'
  )![0]
  const draft = {
    action: 'create',
    prompt: 'Summarize updates',
    frequency: 'weekly',
    weekdays: [5],
    time: '12:00',
  }
  const receipt = JSON.stringify({ scheduledProposal: 'draft-id' })
  const input = vi.fn().mockResolvedValue(receipt)
  const result = await tool.execute('call', draft, undefined, undefined, {
    hasUI: true,
    ui: { input },
  })
  expect(input).toHaveBeenCalledWith(
    'atomic-schedule-proposal-v1',
    JSON.stringify(draft),
    expect.anything()
  )
  expect(result.content).toEqual([{ type: 'text', text: receipt }])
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
  expect(prompt).toContain('[project notes](docs/notes.md)')
  expect(prompt).toContain('ordinary assistant text between actions')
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
  expect(
    hook('before_provider_request')({
      payload: { ...payload, max_tokens: 800 },
    })
  ).toMatchObject({
    reasoning_budget_tokens: 600,
    max_tokens: 800,
  })
  expect(hook('before_provider_request')({ payload })).toMatchObject({
    chat_template_kwargs: payload.chat_template_kwargs,
    reasoning_budget_tokens: 1024,
  })
})

it('retries an unavailable planning tool once as text and restores read-only tools after settling', () => {
  const file = join(scratch, 'integrations.json')
  const activeTools = ['read', 'ask_user']
  writeFileSync(
    file,
    JSON.stringify({ planMode: true, activeTools, skills: [], tools: [] })
  )
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', file)
  const on = vi.fn()
  const setActiveTools = vi.fn()
  register({
    on,
    setActiveTools,
    registerTool: vi.fn(),
  } as unknown as Parameters<typeof register>[0])
  const hook = (name: string) =>
    on.mock.calls.find(([event]) => event === name)![1]
  const ctx = { hasPendingMessages: () => false, abort: vi.fn() }
  const message = {
    role: 'assistant',
    stopReason: 'length',
    content: [{ type: 'toolCall', name: 'write', arguments: {} }],
  }
  expect(hook('message_end')({ message }, ctx).message.atomicContinue).toBe(
    true
  )
  expect(hook('turn_end')({ message, entries: [] }, ctx).continue).toBe(true)
  expect(setActiveTools).toHaveBeenLastCalledWith([])
  const retry = hook('message_end')({ message }, ctx)
  expect(retry.message.stopReason).toBe('error')
  expect(ctx.abort).toHaveBeenCalledOnce()
  expect(hook('turn_end')({ message, entries: [] }, ctx)).toBeUndefined()
  hook('agent_settled')()
  expect(setActiveTools).toHaveBeenLastCalledWith(activeTools)
  expect(
    hook('turn_end')(
      { message, entries: [] },
      { hasPendingMessages: () => true }
    )
  ).toBeUndefined()
  const read = {
    ...message,
    stopReason: 'toolUse',
    content: [{ type: 'toolCall', name: 'read' }],
  }
  expect(hook('turn_end')({ message: read, entries: [] }, ctx)).toBeUndefined()
})

it('leaves a stream interrupted inside a tool call for manual recovery', () => {
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', '')
  const on = vi.fn()
  register({ on, registerTool: vi.fn() } as unknown as Parameters<
    typeof register
  >[0])
  const hook = (name: string) =>
    on.mock.calls.find(([event]) => event === name)![1]
  const ctx = { hasPendingMessages: () => false, abort: vi.fn() }
  const msg = {
    role: 'assistant',
    stopReason: 'error',
    errorMessage: 'Stream ended without finish_reason',
    content: [
      { type: 'text', text: 'Writing changes' },
      { type: 'toolCall', id: 'tool1', name: 'write' },
    ],
  }
  expect(
    hook('message_end')({ message: msg }, ctx).message.atomicContinue
  ).toBeUndefined()
  expect(ctx.abort).toHaveBeenCalledOnce()
  expect(hook('agent_before_settle')({ entries: [] })).toBeUndefined()
})

it('requires approval to list a local folder in a restricted session', async () => {
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', '')
  const on = vi.fn()
  register({ on, registerTool: vi.fn() } as unknown as Parameters<
    typeof register
  >[0])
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

it('limits remembered HTTPS reads to one origin and ignores shell expressions', async () => {
  const match = (command: string) => scopedCommand('bash', { command }, scratch)
  const read = await match('curl -fsS https://docs.example.com/a')
  expect(read?.scope).toEqual({
    kind: 'site',
    target: 'https://docs.example.com',
    key: 'https://docs.example.com',
  })
  expect(read?.command).toContain(' -q --globoff --proto =https --max-redirs 0')
  expect((await match('curl -I https://docs.example.com/b'))?.scope).toEqual(
    read?.scope
  )
  expect((await match('curl https://other.example.com/'))?.scope).not.toEqual(
    read?.scope
  )
  for (const command of [
    'curl -L https://docs.example.com/',
    'curl -d data https://docs.example.com/',
    'curl http://docs.example.com/',
    'curl https://docs.example.com/ && pwd',
    'curl -o file https://docs.example.com/',
  ])
    expect(await match(command)).toBeUndefined()
})

it.skipIf(process.platform === 'win32')(
  'binds a script grant to its bytes and argv, including after the dialog opens',
  async () => {
    const path = join(scratch, 'verify.sh')
    writeFileSync(path, 'echo "$1"')
    const match = (command: string) =>
      scopedCommand('bash', { command }, scratch)
    const first = await match('sh ./verify.sh alpha')
    expect(first?.scope.target).toBe(realpathSync(path))
    expect(
      execFileSync('/bin/sh', ['-c', first!.command], {
        cwd: scratch,
        encoding: 'utf8',
      }).trim()
    ).toBe('alpha')
    expect((await match('sh ./verify.sh beta'))?.scope.key).not.toBe(
      first?.scope.key
    )
    writeFileSync(path, 'echo updated')
    expect((await match('sh ./verify.sh alpha'))?.scope.key).not.toBe(
      first?.scope.key
    )
    expect(() =>
      execFileSync('/bin/sh', ['-c', first!.command], {
        cwd: scratch,
        stdio: 'pipe',
      })
    ).toThrow()
    expect(await match('sh ./verify.sh alpha; pwd')).toBeUndefined()
  }
)

it('asks one grouped RPC question in a secure plan and preserves restrictions on other tools', async () => {
  const file = join(scratch, 'integrations.json')
  writeFileSync(
    file,
    JSON.stringify({
      tools: [],
      skills: [],
      activeTools: ['ask_user'],
      planMode: true,
      secureProject: true,
    })
  )
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', file)
  const on = vi.fn()
  const registerTool = vi.fn()
  register({ on, registerTool } as unknown as Parameters<typeof register>[0])
  const tool = registerTool.mock.calls.find(
    ([tool]) => tool.name === 'ask_user'
  )![0]
  const hook = (event: string) =>
    on.mock.calls.find(([name]) => name === event)![1]
  const questions = [
    { question: 'Platform?', options: ['Browser', 'Console'] },
    { question: 'Genre?', options: ['Puzzle', 'Arcade'] },
  ]
  const rows = JSON.stringify([
    { question: 'Platform?', answers: ['Browser'], status: 'answered' },
    { question: 'Genre?', answers: [], status: 'skipped' },
  ])
  const ctx = {
    hasUI: true,
    ui: { input: vi.fn().mockResolvedValue(rows), select: vi.fn() },
  }
  const controller = new AbortController()
  const execute = () =>
    tool.execute('call', { questions }, controller.signal, undefined, ctx)
  expect(await hook('tool_call')({ toolName: 'ask_user' }, ctx)).toBeUndefined()
  expect(await hook('tool_call')({ toolName: 'bash' }, ctx)).toMatchObject({
    block: true,
  })
  expect(ctx.ui.select).not.toHaveBeenCalled()
  expect((await execute()).content).toEqual([{ type: 'text', text: rows }])
  expect(ctx.ui.input).toHaveBeenCalledWith(
    'atomic-chat-questions-v1',
    JSON.stringify(questions),
    { signal: controller.signal }
  )
  await expect(execute()).rejects.toThrow(/skipped/)
  expect(ctx.ui.input).toHaveBeenCalledTimes(1)
  hook('agent_settled')()
  ctx.ui.input.mockResolvedValueOnce(undefined)
  await expect(execute()).rejects.toThrow(/interrupted/)
  controller.abort()
  await expect(execute()).rejects.toThrow(/unavailable/)
  expect(ctx.ui.input).toHaveBeenCalledTimes(2)
})

it.each(['report.md', '@report.md', 'my\u3000report.md'])('warns about overwriting %s and reports only successful approved writes', async (path) => {
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', '')
  const on = vi.fn()
  register({ on, registerTool: vi.fn() } as unknown as Parameters<typeof register>[0])
  const hook = (type: string) => on.mock.calls.find(([event]) => event === type)![1]
  const select = vi.fn().mockResolvedValue('Allow')
  const ctx = { cwd: scratch, hasUI: true, ui: { select } }
  const event = { toolName: 'write', toolCallId: 'a', input: { path } }
  await hook('tool_call')(event, ctx)
  expect(JSON.parse(select.mock.calls[0][0]).overwrite).toBeUndefined()
  expect(await hook('tool_result')(event, ctx)).toMatchObject({details:{atomicFileChange:'created'}})
  writeFileSync(join(scratch, path), 'previous')
  await hook('tool_call')(event, ctx)
  expect(JSON.parse(select.mock.calls[1][0]).overwrite).toBe(true)
  expect(await hook('tool_result')(event, ctx)).toMatchObject({details:{atomicFileChange:'updated'}})
  await hook('tool_call')(event, ctx)
  expect(await hook('tool_result')({...event,isError:true}, ctx)).toBeUndefined()
  select.mockResolvedValueOnce('Deny')
  expect(await hook('tool_call')(event, ctx)).toMatchObject({block:true})
  expect(await hook('tool_result')(event, ctx)).toBeUndefined()
})

it('reports only existing external targets from successful filesystem tools', async () => {
  vi.stubEnv('ATOMIC_PI_INTEGRATIONS', '')
  const on = vi.fn()
  register({ on, registerTool: vi.fn() } as unknown as Parameters<typeof register>[0])
  const result = on.mock.calls.find(([name]) => name === 'tool_result')![1]
  // Keep the positive fixture outside the OS temporary directory.
  const folder = mkdtempSync(join(process.cwd(), 'atomic-external-'))
  try {
    const cwd = join(folder, 'workspace')
    mkdirSync(cwd)
    const report = (toolName: string, path: string, isError = false) =>
      result({ toolName, input: { path }, isError, details: { marker: 1 } }, { cwd })
    const local = join(cwd, 'local.txt')
    const temp = join(scratch, 'temp.txt')
    writeFileSync(local, '')
    writeFileSync(temp, '')
    expect(await report('read', local)).toBeUndefined()
    expect(await report('read', temp)).toBeUndefined()
    const path = join(folder, 'my file.txt')
    writeFileSync(path, 'example')
    const expected = { details: { marker: 1, atomicExternalFolder: realpathSync(folder) } }
    for (const tool of ['read', 'write', 'edit']) {
      expect(await report(tool, path)).toEqual(expected)
      expect(await report(tool, path, true)).toBeUndefined()
    }
    expect(await report('ls', folder)).toEqual(expected)
    const reports = join(folder, 'reports')
    mkdirSync(reports)
    symlinkSync(reports, join(cwd, '@reports'), 'junction')
    expect(await report('ls', '@reports')).toEqual({
      details: { marker: 1, atomicExternalFolder: realpathSync(reports) },
    })
    expect(await report('read', '../my file.txt')).toEqual(expected)
    expect(await report('read', join(folder, 'missing'))).toBeUndefined()
    expect(await report('bash', path)).toBeUndefined()
    expect(await report('read', folder)).toBeUndefined()
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
