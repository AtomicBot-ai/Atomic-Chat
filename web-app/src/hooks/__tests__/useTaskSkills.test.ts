import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import type { AgentSkill } from '@/services/agent/skills'
import { useMCPServers } from '../useMCPServers'
import { useTaskSkills } from '../useTaskSkills'
import { useToolAvailable } from '../useToolAvailable'

const notes: AgentSkill = {
  name: 'read-notes',
  description: 'Read my notes',
  version: '1',
  requiresTools: ['mcp.notes.find'],
  requiresScripts: [],
  dangerous: false,
  platforms: null,
  enabled: true,
  compatible: true,
  reserved: false,
  unavailableReasons: ['Required tool `mcp.notes.find` is unavailable'],
  error: null,
}
const tools = [
  { server: 'notes', name: 'find', description: '', inputSchema: {} },
]

beforeEach(() => {
  useToolAvailable.setState({
    mutedSkills: {},
    disabledTools: {},
    mutedServers: {},
    defaultDisabledTools: [],
    defaultMutedServers: [],
  })
  useMCPServers.setState({
    mcpServers: {
      notes: { command: 'notes', args: [], env: {}, active: true },
    },
  })
})

it('resolves a missing tool only for tasks allowed to use its connector', () => {
  const { result } = renderHook(() => {
    const policy = { folders: [], network: false, allowedMcpServers: [] }
    return {
      allowed: useTaskSkills([notes], 'a', false, undefined, tools)[0],
      blocked: useTaskSkills([notes], 'b', false, policy, tools)[0],
      planning: useTaskSkills([notes], 'c', true, undefined, tools)[0],
    }
  })
  expect(result.current.allowed).toMatchObject({
    enabled: true,
    unavailableReasons: [],
  })
  expect(result.current.blocked.enabled).toBe(false)
  expect(result.current.planning.enabled).toBe(false)
  act(() =>
    useToolAvailable
      .getState()
      .setToolDisabledForThread('a', 'notes', 'find', false)
  )
  expect(result.current.allowed.enabled).toBe(false)
  expect(result.current.allowed.unavailableReasons).toEqual(
    notes.unavailableReasons
  )
})

it('keeps task switches local and cannot re-enable a global exclusion', () => {
  const skills = [notes, { ...notes, name: 'disabled', enabled: false }]
  const { result } = renderHook(() => [
    useTaskSkills(skills, 'a', false, undefined, tools),
    useTaskSkills(skills, 'b', false, undefined, tools),
  ])
  act(() => useToolAvailable.getState().setSkillMuted('a', notes.name, true))
  expect(result.current[0].map((skill) => skill.enabled)).toEqual([
    false,
    false,
  ])
  expect(result.current[1].map((skill) => skill.enabled)).toEqual([true, false])
  act(() => useToolAvailable.getState().setSkillMuted('a', 'disabled', false))
  expect(result.current[0][1].enabled).toBe(false)
})
