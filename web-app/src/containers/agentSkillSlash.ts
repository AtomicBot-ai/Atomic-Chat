import type { AgentSkill } from '@/services/agent/skills'

export type AgentSkillSlashQuery = {
  start: number
  end: number
  query: string
}

/**
 * The "/" menu lists the same skills on both engines. A skill picked here is
 * an explicit request, so chat mode takes it too — even a bundled one written
 * for the agent's `os.*` tools — and injects its instructions into the system
 * prompt (see `@/lib/chat-skill-injection`).
 */
export function filterAgentSkills(
  skills: AgentSkill[],
  query: string
): AgentSkill[] {
  return skills.filter(
    (skill) =>
      skill.enabled &&
      skill.compatible &&
      !skill.error &&
      matchesSkill(skill, query)
  )
}

export function findAvailableAgentSkill(
  skills: AgentSkill[],
  name: string
): AgentSkill | null {
  return (
    skills.find(
      (skill) =>
        skill.name === name &&
        skill.enabled &&
        skill.compatible &&
        !skill.error &&
        skill.unavailableReasons.length === 0
    ) ?? null
  )
}

export function moveAgentSkillActiveIndex(
  current: number,
  direction: 1 | -1,
  count: number
): number {
  if (count <= 0) return 0
  return (current + direction + count) % count
}

export function findAgentSkillSlashQuery(
  value: string,
  cursor: number | null
): AgentSkillSlashQuery | null {
  if (cursor === null) return null

  const prefix = value.slice(0, cursor)
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(prefix)
  if (!match) return null

  const slashOffset = match[0].lastIndexOf('/')
  return {
    start: match.index + slashOffset,
    end: cursor,
    query: match[1].toLowerCase(),
  }
}

export function replaceAgentSkillSlashQuery(
  value: string,
  query: AgentSkillSlashQuery,
  skillName: string
): { value: string; cursor: number } {
  const invocation = `/${skillName}`
  return {
    value: `${value.slice(0, query.start)}${invocation}${value.slice(query.end)}`,
    cursor: query.start + invocation.length,
  }
}

export function containsAgentSkillInvocation(
  value: string,
  skillName: string
): boolean {
  return invocationPattern(skillName).test(value)
}

function invocationPattern(skillName: string) {
  const escapedName = skillName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)/${escapedName}(?=[\\s,.;:!?]|$)`)
}

export function prependAgentSkillInvocation(
  value: string,
  skillName: string
): { value: string; cursor: number } {
  if (containsAgentSkillInvocation(value, skillName)) {
    return { value, cursor: value.length }
  }

  const invocation = `/${skillName}`
  const nextValue = value ? `${invocation} ${value}` : invocation
  return { value: nextValue, cursor: invocation.length }
}

export function removeAgentSkillInvocation(value: string, skillName: string) {
  const match = invocationPattern(skillName).exec(value)
  if (!match) return value
  const rest = value.slice(match.index + match[0].length)
  const before = value.slice(0, match.index)
  const separator = !rest && match[1] === ' ' ? '' : match[1]
  return before + separator + rest.replace(/^ /, '')
}

export function skillTitle(name: string) {
  const title = name.replace(/^skill:/, '').replace(/[-_]+/g, ' ')
  return title
    .replace(
      /\b(pdf|xlsx|github|ffmpeg|imagemagick)\b/gi,
      (word) =>
        ({ github: 'GitHub', ffmpeg: 'FFmpeg', imagemagick: 'ImageMagick' })[
          word.toLowerCase()
        ] ?? word.toUpperCase()
    )
    .replace(/^./, (c) => c.toUpperCase())
}

const recentKey = 'atomic-recent-skills'
export function recentSkills(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(recentKey) ?? '[]')
    return Array.isArray(stored)
      ? stored.filter((name) => typeof name === 'string').slice(0, 4)
      : []
  } catch {
    return []
  }
}

export function recordSkill(name: string) {
  const next = [name, ...recentSkills().filter((item) => item !== name)].slice(
    0,
    4
  )
  try {
    localStorage.setItem(recentKey, JSON.stringify(next))
  } catch {
    // Recency still works in memory when the profile is read-only.
  }
  return next
}

export function matchesSkill(skill: AgentSkill, query: string) {
  const needle = query.trim().toLowerCase()
  return (
    !needle ||
    [skill.name, skillTitle(skill.name), skill.description].some((text) =>
      text.toLowerCase().includes(needle)
    )
  )
}

export function skillSuggestions(
  skills: AgentSkill[],
  query: string,
  recent: string[]
) {
  const matched = skills.filter(
    (s) => !s.error && s.compatible && matchesSkill(s, query)
  )
  const rank = (s: AgentSkill) => {
    if (query)
      return Number(!s.name.toLowerCase().startsWith(query.toLowerCase()))
    const index = recent.indexOf(s.name)
    return index < 0 ? recent.length : index
  }
  return matched.sort((a, b) => rank(a) - rank(b))
}
