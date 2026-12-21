import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_HEADING_KEYS,
  HOME_HEADING_KEYS,
  getDayPeriod,
  nextDayPeriodChange,
  useAgentHeading,
  useHomeHeading,
  useHomeHeadingClock,
} from '@/hooks/useHomeHeading'
import { startNewChat } from '@/lib/pi/navigation'

function Clock() {
  useHomeHeadingClock()
  return null
}
const local = (hour: number, minute = 0) => new Date(2026, 10, 23, hour, minute)
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(local(10))
  useHomeHeading.setState({ period: 'morning', index: null, remaining: [] })
  useAgentHeading.setState({ index: null, remaining: [] })
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
})

describe('agent greetings', () => {
  it('lets a newly mounted home choose the first phrase when leaving a thread', () => {
    window.history.replaceState(null, '', '/agent/thread')
    startNewChat('agent')
    expect(useAgentHeading.getState().index).toBeNull()
  })

  it('rotates on each new task in Agent without consuming chat greetings', () => {
    window.history.replaceState(null, '', '/agent/')
    const count = AGENT_HEADING_KEYS.length
    const choices = Array.from({ length: count * 2 }, () => {
      startNewChat('agent')
      const { index } = useAgentHeading.getState()
      return index === null ? null : AGENT_HEADING_KEYS[index]
    })

    expect(new Set(choices.slice(0, count))).toEqual(
      new Set(AGENT_HEADING_KEYS)
    )
    expect(new Set(choices.slice(count))).toEqual(new Set(AGENT_HEADING_KEYS))
    for (let i = 1; i < choices.length; i++) {
      expect(choices[i]).not.toBe(choices[i - 1])
    }
    expect(useHomeHeading.getState().index).toBeNull()

    const agentSelection = useAgentHeading.getState().index
    window.history.replaceState(null, '', '/')
    startNewChat('chat')
    expect(useHomeHeading.getState().index).not.toBeNull()
    expect(useAgentHeading.getState().index).toBe(agentSelection)
  })
})
describe('system-time greetings', () => {
  it('uses the local hour at every day-period boundary', () => {
    for (const [hour, period] of [
      [0, 'night'],
      [4, 'night'],
      [5, 'morning'],
      [11, 'morning'],
      [12, 'afternoon'],
      [16, 'afternoon'],
      [17, 'evening'],
      [22, 'evening'],
      [23, 'night'],
    ] as const)
      expect(getDayPeriod(local(hour))).toBe(period)
    const next = nextDayPeriodChange(local(23, 59))
    expect(next.getDate()).toBe(24)
    expect(next.getHours()).toBe(5)
  })
  it('mixes neutral phrases with current-period greetings without consecutive repeats', () => {
    expect(
      HOME_HEADING_KEYS.filter((key) => !key.includes('{period}'))
    ).toEqual([
      'description',
      'homeHeadings.mind',
      'homeHeadings.explore',
      'homeHeading',
      'homeHeadings.local',
      'homeHeadings.privacy',
      'homeHeadings.offline',
    ])
    const count = HOME_HEADING_KEYS.length
    const choices = Array.from({ length: count * 3 }, () => {
      useHomeHeading.getState().advance()
      return useHomeHeading.getState().index
    })
    for (let i = 0; i < choices.length; i += count)
      expect(new Set(choices.slice(i, i + count)).size).toBe(count)
    for (let i = 1; i < choices.length; i++)
      expect(choices[i]).not.toBe(choices[i - 1])
    vi.setSystemTime(local(18))
    useHomeHeading.getState().advance()
    expect(useHomeHeading.getState().period).toBe('evening')
  })
  it('updates at a boundary and on wake, without a polling interval', () => {
    vi.setSystemTime(local(11, 59))
    useHomeHeading.getState().advance()
    const view = render(<Clock />)
    expect(vi.getTimerCount()).toBe(1)
    act(() => vi.advanceTimersByTime(60051))
    expect(useHomeHeading.getState().period).toBe('afternoon')
    vi.setSystemTime(local(23))
    act(() => window.dispatchEvent(new Event('focus')))
    expect(useHomeHeading.getState().period).toBe('night')
    expect(vi.getTimerCount()).toBe(1)
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
