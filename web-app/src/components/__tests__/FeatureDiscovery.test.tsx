import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { DiscoveryMark } from '../FeatureDiscovery'
import {
  useFeatureDiscovery,
  type DiscoveryTarget,
} from '@/stores/feature-discovery'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function Targets() {
  const visit = useFeatureDiscovery((state) => state.visit)
  return (
    <>
      {(['agent', 'server', 'account'] as DiscoveryTarget[]).map((target) => (
        <button key={target} onClick={() => visit(target)}>
          {target}
          <DiscoveryMark target={target} />
        </button>
      ))}
    </>
  )
}
const marks = () =>
  [...document.querySelectorAll('[data-feature-mark]')].map((node) =>
    node.getAttribute('data-feature-mark')
  )
beforeEach(() => {
  localStorage.clear()
  useFeatureDiscovery.setState(useFeatureDiscovery.getInitialState())
  toast.mockReset()
  vi.stubGlobal('IntersectionObserver', undefined)
})

it('highlights Agent on an existing profile only on the first visible visit', async () => {
  const view = render(<Targets />)
  expect(marks()).toEqual(['agent'])
  view.unmount()
  await useFeatureDiscovery.persist.rehydrate()
  render(<Targets />)
  expect(marks()).toEqual([])
})
it('remembers each visited target without showing a toast', async () => {
  useFeatureDiscovery.getState().enable()
  const view = render(<Targets />)
  expect(marks()).toEqual(['agent', 'server', 'account'])
  fireEvent.click(screen.getByText('account'))
  fireEvent.click(screen.getByText('agent'))
  expect(marks()).toEqual(['server'])
  view.unmount()
  await useFeatureDiscovery.persist.rehydrate()
  render(<Targets />)
  expect(marks()).toEqual(['server'])
  expect(toast).not.toHaveBeenCalled()
})

it('ends the Agent highlight even when the remaining onboarding marks stay visible', () => {
  vi.useFakeTimers()
  try {
    useFeatureDiscovery.getState().enable()
    render(<Targets />)
    expect(marks()).toContain('agent')
    act(() => vi.advanceTimersByTime(6000))
    expect(marks()).toEqual(['server', 'account'])
  } finally {
    vi.useRealTimers()
  }
})
