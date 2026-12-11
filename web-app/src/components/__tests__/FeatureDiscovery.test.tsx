import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentDiscoveryMark } from '../FeatureDiscovery'
import { useFeatureDiscovery } from '@/stores/feature-discovery'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function AgentTab() {
  const visit = useFeatureDiscovery((state) => state.visit)
  return (
    <button onClick={() => visit('agent')}>
      agent
      <AgentDiscoveryMark />
    </button>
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

it('shows the unvisited Agent dot on an existing profile across launches', async () => {
  const view = render(<AgentTab />)
  expect(marks()).toEqual(['agent'])
  view.unmount()
  await useFeatureDiscovery.persist.rehydrate()
  render(<AgentTab />)
  expect(marks()).toEqual(['agent'])
})
it('remembers the Agent click without showing a toast', async () => {
  const view = render(<AgentTab />)
  expect(marks()).toEqual(['agent'])
  fireEvent.click(screen.getByText('agent'))
  expect(marks()).toEqual([])
  view.unmount()
  await useFeatureDiscovery.persist.rehydrate()
  render(<AgentTab />)
  expect(marks()).toEqual([])
  expect(toast).not.toHaveBeenCalled()
})

it('ends the Agent animation while keeping its unvisited dot', () => {
  vi.useFakeTimers()
  try {
    render(<AgentTab />)
    expect(document.querySelector('.motion-safe\\:animate-ping')).not.toBeNull()
    act(() => vi.advanceTimersByTime(6000))
    expect(document.querySelector('.motion-safe\\:animate-ping')).toBeNull()
    expect(marks()).toEqual(['agent'])
  } finally {
    vi.useRealTimers()
  }
})
