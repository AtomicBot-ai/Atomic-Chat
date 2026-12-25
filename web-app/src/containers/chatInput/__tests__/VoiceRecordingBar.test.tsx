import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useVoiceInput } from '@/hooks/useVoiceInput'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import VoiceRecordingBar from '../VoiceRecordingBar'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

beforeEach(() => {
  vi.useFakeTimers()
  useVoiceInput.setState({
    ownerKey: 'owner',
    phase: 'listening',
    startedAt: Date.now(),
    level: 0.6,
    cancel: vi.fn(),
  })
})
afterEach(() => {
  cleanup()
  useVoiceInput.setState(useVoiceInput.getInitialState())
  useInterfaceSettings.setState({ reduceMotion: false })
  vi.useRealTimers()
})

it('samples live levels only in the owning composer and stops when transcribing', () => {
  const view = render(
    <>
      <VoiceRecordingBar threadKey="other" />
      <VoiceRecordingBar threadKey="owner" />
    </>
  )
  const bar = screen.getByTestId('voice-recording-bar')
  const bars = bar.querySelectorAll<HTMLElement>(
    '.composer-voice-waveform > span'
  )
  expect(bars).toHaveLength(18)
  const scale = (i: number) => bars[i].style.getPropertyValue('--voice-sample')
  act(() => vi.advanceTimersByTime(85))
  expect(Number(scale(17))).toBeGreaterThan(Number(scale(16)))
  act(() => {
    useVoiceInput.setState({ level: 0 })
    vi.advanceTimersByTime(85)
  })
  expect(Number(scale(17))).toBeLessThan(Number(scale(16)))
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByLabelText('common:voiceInput.elapsed')).toHaveTextContent(
    '0:01'
  )
  act(() => useVoiceInput.setState({ phase: 'transcribing' }))
  expect(scale(17)).toBe('')
  expect(screen.getByRole('status')).toHaveTextContent(
    'common:voiceInput.transcribing'
  )
  act(() => useVoiceInput.setState({ interim: 'Draft phrase' }))
  expect(screen.getByRole('status')).toHaveTextContent('Draft phrase')
  fireEvent.click(screen.getByLabelText('common:voiceInput.cancel'))
  expect(useVoiceInput.getState().cancel).toHaveBeenCalledOnce()
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps the waveform still with reduced motion', () => {
  useInterfaceSettings.setState({ reduceMotion: true })
  render(<VoiceRecordingBar threadKey="owner" />)
  act(() => vi.advanceTimersByTime(340))
  expect(document.querySelector('.composer-voice-waveform [style]')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(
    'common:voiceInput.listening'
  )
})
