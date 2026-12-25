import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { connectorBlock } from '@/hooks/useSecureEnvironments'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import type { SecureEnvironment } from '@/services/chat-exec/types'
import { isWebSearchServer } from '@/lib/web-search'
import {
  findInstalledServer,
  MCP_CONNECTORS,
  type MCPConnector,
} from '@/constants/mcp-connectors'
import { useMCPServers } from '@/hooks/useMCPServers'

const connectorsByName = new Map(
  MCP_CONNECTORS.map((connector) => [connector.name.toLowerCase(), connector])
)
const connectorNames = MCP_CONNECTORS.map(({ name }) => name)
  .sort((left, right) => right.length - left.length)
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
const completeMention = new RegExp(
  `(^|\\s)@(${connectorNames.join('|')})(?=$|[\\s.,!?;:)}\\]])`,
  'giu'
)
const mentionPrefix = /(?:^|\s)@([\p{L}\p{N}_.-]*)$/u
const mentionSuffix = /^[\p{L}\p{N}_.-]*/u

type MentionQuery = {
  value: string
  scope: string
  start: number
  end: number
  text: string
}
export type Mention = { start: number; end: number; connector: MCPConnector }

export function useComposerConnectorMention(
  value: string,
  scope: string,
  initial: boolean,
  environment: SecureEnvironment | undefined,
  enabled: boolean,
  onChange: (value: string, caret: number) => void
) {
  const servers = useMCPServers((state) => state.mcpServers)
  const [pending, setQuery] = useState<MentionQuery | null>(null)
  const [index, setIndex] = useState(0)
  const listId = useId()
  const query =
    enabled && pending?.scope === scope && pending.value === value
      ? pending
      : null
  const muted = useToolAvailable((state) =>
    initial
      ? state.defaultMutedServers
      : (state.mutedServers[scope] ?? state.defaultMutedServers)
  )
  const available = useMemo(() => {
    if (!enabled) return []
    return MCP_CONNECTORS.filter((connector) => {
      const installed = findInstalledServer(connector, servers)
      if (!installed?.config.active || muted.includes(installed.key))
        return false
      return !connectorBlock(
        environment,
        installed.key,
        isWebSearchServer(installed.key, installed.config)
      )
    })
  }, [enabled, environment, muted, servers])
  const choices = useMemo(() => {
    if (!query) return []
    const text = query.text.toLowerCase()
    return available.filter(
      (connector) =>
        connector.name.toLowerCase().includes(text) ||
        connector.serverKey.includes(text)
    )
  }, [available, query])
  const mentions = useMemo(() => {
    if (!value.includes('@')) return []
    return Array.from(
      value.matchAll(completeMention),
      (match): Mention => ({
        start: match.index + match[1].length,
        end: match.index + match[0].length,
        connector: connectorsByName.get(match[2].toLowerCase())!,
      })
    ).filter(({ connector }) => available.includes(connector))
  }, [available, value])
  const activeIndex = Math.min(index, Math.max(0, choices.length - 1))

  const updateQuery = (text: string, start: number, end: number) => {
    const match =
      start === end ? text.slice(0, start).match(mentionPrefix) : null
    setIndex(0)
    if (!match) {
      setQuery(null)
      return
    }
    const tokenStart = start - match[1].length - 1
    const existing =
      text === value
        ? mentions.find((mention) => mention.start === tokenStart)
        : undefined
    const suffix = text.slice(start).match(mentionSuffix)?.[0] ?? ''
    setQuery({
      value: text,
      scope,
      start: tokenStart,
      end: existing?.end ?? start + suffix.length,
      text: match[1],
    })
  }
  const dismiss = () => setQuery(null)
  const select = (connector: MCPConnector) => {
    if (!query) return
    const rest = value.slice(query.end)
    const mention = '@' + connector.name
    const space = /^[\s.,!?;:)}\]]/.test(rest) ? '' : ' '
    const caret =
      query.start + mention.length + (space || rest.startsWith(' ') ? 1 : 0)
    dismiss()
    onChange(value.slice(0, query.start) + mention + space + rest, caret)
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !query ||
      !choices.length ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1
      setIndex((activeIndex + step + choices.length) % choices.length)
    } else if (
      (event.key === 'Enter' || event.key === 'Tab') &&
      !event.shiftKey
    ) {
      select(choices[activeIndex])
    } else if (event.key === 'Escape') {
      dismiss()
    } else {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  return {
    mentions,
    choices,
    activeIndex,
    setIndex,
    listId,
    select,
    updateQuery,
    dismiss,
    handleKeyDown,
  }
}
