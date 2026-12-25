import { useMemo } from 'react'
import { FILESYSTEM_SERVER_KEY } from '@/constants/mcp-connectors'
import { useMCPServers } from './useMCPServers'
import { createToolKey, useToolAvailable } from './useToolAvailable'
import { connectorBlock } from './useSecureEnvironments'
import { isWebSearchServer } from '@/lib/web-search'
import type { AgentSkill } from '@/services/agent/skills'
import type { SecureEnvironment } from '@/services/chat-exec/types'
import type { MCPTool } from '@/types/completion'

// The global registry does not know which MCP tools a particular task can see.
// Resolve those requirements against the same names that the Pi bridge adds.
export function useTaskSkills(
  skills: AgentSkill[],
  scope: string | undefined,
  planning: boolean,
  environment: SecureEnvironment | undefined,
  tools: MCPTool[]
) {
  const muted = useToolAvailable((s) =>
    scope ? s.mutedSkills[scope] : undefined
  )
  const servers = useMCPServers((s) => s.mcpServers)
  const blocked = useToolAvailable(
    (s) => s.mutedServers[scope ?? ''] ?? s.defaultMutedServers
  )
  const disabled = useToolAvailable(
    (s) => s.disabledTools[scope ?? ''] ?? s.defaultDisabledTools
  )
  return useMemo(() => {
    if (!scope) return skills
    const names = new Set<string>()
    for (const { server, name } of tools) {
      const config = servers[server]
      if (
        planning ||
        server === FILESYSTEM_SERVER_KEY ||
        (config && !config.active) ||
        blocked.includes(server) ||
        disabled.includes(createToolKey(server, name)) ||
        connectorBlock(
          environment,
          server,
          Boolean(config && isWebSearchServer(server, config))
        )
      )
        continue
      names.add(name)
      names.add(['mcp', server, name].join('.'))
    }
    return skills.map((skill) => {
      const missing = skill.unavailableReasons.filter((reason) => {
        const tool = skill.requiresTools.find((name) =>
          reason.includes('`' + name + '`')
        )
        return !tool || !names.has(tool)
      })
      const limited =
        planning && skill.reserved && skill.name === 'schedule-task'
      return {
        ...skill,
        unavailableReasons: missing,
        enabled:
          skill.enabled &&
          !limited &&
          !missing.length &&
          !muted?.includes(skill.name),
      }
    })
  }, [
    skills,
    scope,
    planning,
    environment,
    tools,
    servers,
    blocked,
    disabled,
    muted,
  ])
}
