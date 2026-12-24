import { useEffect, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import type { I18nInstance } from '@/i18n/setup'
import type { ChatMode } from '@/lib/pi/navigation'

export const HOME_HEADING_KEYS = [
  'description',
  'homeHeadings.mind',
  'homeHeadings.explore',
  'homeHeading',
  'homeHeadings.local',
  'homeHeadings.privacy',
  'homeHeadings.offline',
  'homeHeadings.{period}.welcome',
  'homeHeadings.{period}.start',
  'homeHeadings.{period}.ideas',
] as const
export type DayPeriod = 'morning' | 'afternoon' | 'evening' | 'night'

export const AGENT_HEADING_KEYS = [
  'agentHeadings.delegate',
  'agentHeadings.start',
  'agentHeadings.check',
  'agentHeadings.prepare',
  'agentHeadings.plan',
] as const

/** Translations mark the whole inflected word to keep the accent in the right place. */
export function splitAgentHeading(
  text: string
): [start: string, word?: string, end?: string] {
  const accent = /<agent>([^<]+)<\/agent>/.exec(text)
  if (!accent) return [text]
  return [
    text.slice(0, accent.index),
    accent[1],
    text.slice(accent.index + accent[0].length),
  ]
}

const extraHeadingKeys = [
  'homeHeadings.extra.thinkLocal',
  'homeHeadings.extra.localTime',
  'homeHeadings.extra.cloudsCanWait',
  'homeHeadings.extra.roomToThink',
  'homeHeadings.extra.smallTalk',
  'homeHeadings.extra.momentOffline',
  'homeHeadings.extra.yourSpace',
  'homeHeadings.extra.localIdeas',
  'homeHeadings.extra.noCloud',
  'homeHeadings.extra.keepItLocal',
] as const

const allHeadingKeys = [...HOME_HEADING_KEYS, ...extraHeadingKeys]
const headingIndices = HOME_HEADING_KEYS.map((_, index) => index)
const allHeadingIndices = allHeadingKeys.map((_, index) => index)
const agentHeadingIndices = AGENT_HEADING_KEYS.map((_, index) => index)
const measureHeadingFit: {
  chat?: (period: DayPeriod) => number[]
  agent?: () => number[]
} = {}

export function homeHeadingKey(index: number, period: DayPeriod) {
  return allHeadingKeys[index].replace('{period}', period)
}

/** Date#getHours follows the device's local clock and timezone. */
export function getDayPeriod(date = new Date()): DayPeriod {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 17) return 'afternoon'
  if (hour >= 17 && hour < 23) return 'evening'
  return 'night'
}

export function nextDayPeriodChange(now = new Date()): Date {
  const next = new Date(now)
  const boundary = [5, 12, 17, 23].find((hour) => hour > now.getHours())
  next.setHours(boundary ?? 29, 0, 0, 0)
  return next
}

type HeadingRotation = {
  index: number | null
  remaining: number[]
}

function nextHeading(
  { index, remaining }: HeadingRotation,
  eligible: number[]
): HeadingRotation {
  const choices = remaining.filter((candidate) => eligible.includes(candidate))
  if (choices.length === 0) {
    choices.push(...eligible)
    for (let i = choices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[choices[i], choices[j]] = [choices[j], choices[i]]
    }
    // Avoid a repeat across the boundary between two complete rounds.
    if (choices.length > 1 && choices[0] === index) {
      choices.push(choices.shift()!)
    }
  }
  return { index: choices[0] ?? null, remaining: choices.slice(1) }
}

type HeadingState = HeadingRotation & {
  advance: () => void
}

/** Shuffle neutral phrases together with greetings for the current local period. */
export const useHomeHeading = create<HeadingState & { period: DayPeriod }>(
  (set) => ({
    period: getDayPeriod(),
    index: null,
    remaining: [],
    advance: () =>
      set((state) => {
        const period = getDayPeriod()
        const eligible = measureHeadingFit.chat?.(period) ?? headingIndices
        const rotation =
          period === state.period
            ? state
            : { index: state.index, remaining: [] }
        return { ...nextHeading(rotation, eligible), period }
      }),
  })
)

export const useAgentHeading = create<HeadingState>((set) => ({
  index: null,
  remaining: [],
  advance: () =>
    set((state) =>
      nextHeading(state, measureHeadingFit.agent?.() ?? agentHeadingIndices)
    ),
}))

/**
 * Measure the localized phrases with the heading's own font inside the
 * composer. The observer selects a fitting phrase without setting layout.
 */
export function useFittingHomeHeading(
  heading: HTMLHeadingElement | null,
  translate: (key: string) => string,
  i18n: I18nInstance | undefined,
  enabled: boolean,
  mode: ChatMode = 'chat'
) {
  const language = i18n?.language
  const initialized = useRef(new Set<ChatMode>())

  useLayoutEffect(() => {
    if (!enabled || !heading) return

    const agent = mode === 'agent'
    const getState = agent ? useAgentHeading.getState : useHomeHeading.getState
    const keyFor = agent
      ? (index: number) => AGENT_HEADING_KEYS[index]
      : homeHeadingKey
    const indices = agent ? agentHeadingIndices : allHeadingIndices
    const translations = language && i18n?.resources?.[language]?.chat

    const measure = (period = useHomeHeading.getState().period) => {
      // Only rotate through phrases translated into this language. The
      // normal English fallback would otherwise mix languages in one round.
      const candidates = indices.filter((index) => {
        if (!translations) return true
        let value: unknown = translations
        for (const part of keyFor(index, period).split('.')) {
          if (!value || typeof value !== 'object') return false
          value = (value as Record<string, unknown>)[part]
        }
        return typeof value === 'string'
      })
      const availableWidth = heading.getBoundingClientRect().width
      if (!availableWidth) return candidates

      const probe = document.createElement('span')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText =
        'position:absolute;inset:0 auto auto 0;visibility:hidden;display:flex;flex-direction:column;align-items:flex-start;width:max-content;pointer-events:none'
      for (const index of candidates) {
        const line = document.createElement('span')
        const text = translate(`chat:${keyFor(index, period)}`)
        line.textContent = agent ? splitAgentHeading(text).join('') : text
        probe.append(line)
      }
      heading.append(probe)
      const fitting = candidates.filter(
        (_, position) =>
          probe.children[position].getBoundingClientRect().width <=
          availableWidth
      )
      probe.remove()
      return fitting
    }

    measureHeadingFit[mode] = measure
    const refresh = (synchronous = false) => {
      const { index, advance } = getState()
      const eligible = measure()
      if (index === null ? eligible.length === 0 : eligible.includes(index))
        return
      if (synchronous) flushSync(advance)
      else advance()
    }

    if (initialized.current.has(mode)) refresh()
    else {
      initialized.current.add(mode)
      getState().advance()
    }

    let frame: number | null = null
    const resize = () => {
      if (frame !== null) return
      // Fitting can replace the heading. Keep that synchronous React update
      // outside ResizeObserver delivery so it cannot invalidate the same pass.
      frame = requestAnimationFrame(() => {
        frame = null
        refresh(true)
      })
    }
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(resize)
    observer?.observe(heading)
    document.fonts?.addEventListener('loadingdone', resize)
    return () => {
      observer?.disconnect()
      if (frame !== null) cancelAnimationFrame(frame)
      document.fonts?.removeEventListener('loadingdone', resize)
      if (measureHeadingFit[mode] === measure) delete measureHeadingFit[mode]
    }
  }, [enabled, heading, i18n, language, mode, translate])
}

/** One boundary timer only while Home is mounted; resync after sleep/time changes. */
export function useHomeHeadingClock(enabled = true) {
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout>
    const sync = () => {
      clearTimeout(timer)
      if (document.hidden) return
      if (getDayPeriod() !== useHomeHeading.getState().period)
        useHomeHeading.getState().advance()
      timer = setTimeout(
        sync,
        nextDayPeriodChange().getTime() - Date.now() + 50
      )
    }
    sync()
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [enabled])
}
