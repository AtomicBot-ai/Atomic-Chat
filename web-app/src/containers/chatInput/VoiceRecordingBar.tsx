import { memo, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, usePresence, useReducedMotion } from 'motion/react'
import { IconX } from '@/components/icons/tabler'

import VoiceElapsedTimer from '@/containers/chatInput/VoiceElapsedTimer'
import { Button } from '@/components/ui/button'
import { VOICE_ACTIVE_PHASES } from '@/constants/voice'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useVoiceInput } from '@/hooks/useVoiceInput'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'

type VoiceRecordingBarProps = {
  /** The composer this bar belongs to — `ChatInput`'s `agentModeKey`. */
  threadKey: string
  className?: string
}

function useVoicePresence<Element extends HTMLElement>() {
  const ref = useRef<Element>(null)
  const [present, remove] = usePresence()

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return

    if (present) {
      if (element.dataset.open !== 'true') {
        // Establish the initial style before the first transition.
        void element.offsetHeight
        element.dataset.open = 'true'
      }
      return
    }

    element.dataset.open = 'false'
    // Wait for CSS transitions, including an instant exit with reduced motion.
    // If the element re-enters, its previous exit must leave it mounted.
    let cancelled = false
    const animations = element.getAnimations?.() ?? []
    void Promise.allSettled(
      animations.map((animation) => animation.finished)
    ).then(() => {
      if (!cancelled) remove?.()
    })
    return () => {
      cancelled = true
    }
  }, [present, remove])

  return { ref, present }
}

function VoiceRecordingPanel({ children }: { children: ReactNode }) {
  const { ref, present } = useVoicePresence<HTMLDivElement>()

  return (
    <div
      ref={ref}
      className="composer-voice-panel"
      inert={!present}
      aria-hidden={!present || undefined}
    >
      <div className="composer-voice-panel-clip">{children}</div>
    </div>
  )
}

function VoiceStatusLabel({ children }: { children: string }) {
  const { ref } = useVoicePresence<HTMLSpanElement>()

  return (
    <span ref={ref} className="composer-voice-status-label truncate">
      {children}
    </span>
  )
}

const waveformSamples = Array.from({ length: 18 }, (_, index) => index)

function VoiceWaveform({ listening }: { listening: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const appReducedMotion = useInterfaceSettings((state) => state.reduceMotion)
  const reduceMotion = useReducedMotion() || appReducedMotion

  useEffect(() => {
    if (!ref.current) return

    const bars = Array.from(ref.current.querySelectorAll('span'))
    if (!listening || reduceMotion) {
      bars.forEach((bar) => bar.style.removeProperty('--voice-sample'))
      return
    }
    const levels = waveformSamples.map(() => 0)
    const painted = waveformSamples.map(() => '')
    let interval: number | undefined
    const update = () => {
      const { level } = useVoiceInput.getState()
      levels.shift()
      levels.push(Math.min(1, Math.sqrt(Math.max(0, level - 0.012)) * 1.8))
      bars.forEach((bar, index) => {
        const scale = (0.14 + levels[index] * 0.86).toFixed(3)
        if (painted[index] === scale) return
        painted[index] = scale
        bar.style.setProperty('--voice-sample', scale)
      })
    }
    const updateVisibility = () => {
      window.clearInterval(interval)
      interval = document.hidden ? undefined : window.setInterval(update, 85)
    }
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [listening, reduceMotion])

  return (
    <span ref={ref} className="composer-voice-waveform" aria-hidden="true">
      {waveformSamples.map((index) => (
        <span key={index} />
      ))}
    </span>
  )
}

/**
 * The recording strip, shown in the composer toolbar while dictation runs.
 *
 * Status and discard only — stopping is the microphone button's job, since
 * that is where the user reaches to end what they started there.
 */
const VoiceRecordingBar = memo(function VoiceRecordingBar({
  threadKey,
  className,
}: VoiceRecordingBarProps) {
  const { t } = useTranslation()

  const phase = useVoiceInput((state) => state.phase)
  const ownerKey = useVoiceInput((state) => state.ownerKey)
  const interim = useVoiceInput((state) => state.interim)
  const segmentInFlight = useVoiceInput((state) => state.segmentInFlight)
  const cancel = useVoiceInput((state) => state.cancel)

  const active = ownerKey === threadKey && VOICE_ACTIVE_PHASES.has(phase)

  // The model transcribes a phrase only once it is finished, so the gap
  // between speaking and seeing the words is real. Saying so is the difference
  // between "it is working on it" and "it is broken".
  const status =
    phase === 'starting'
      ? t('common:voiceInput.starting')
      : phase === 'transcribing' || phase === 'finalizing' || segmentInFlight
        ? t('common:voiceInput.transcribing')
        : t('common:voiceInput.listening')
  const label = interim || status

  const bar = (
    <div
      data-testid="voice-recording-bar"
      className={cn('flex h-full min-w-0 items-center gap-2 px-2', className)}
    >
      {/* The phrase being transcribed. It lives here rather than in the
          textarea: a plain <textarea> cannot style a substring, so provisional
          text inside the box would be indistinguishable from committed text. */}
      <span role="status" className="sr-only">
        {label}
      </span>
      <span
        className="composer-voice-status min-w-0 flex-1 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        <AnimatePresence initial={false}>
          <VoiceStatusLabel key={label}>{label}</VoiceStatusLabel>
        </AnimatePresence>
      </span>

      <VoiceWaveform listening={active && phase === 'listening'} />
      <VoiceElapsedTimer className="shrink-0 text-xs text-muted-foreground" />

      {/* Discard only. Stopping lives on the microphone button in the
          toolbar, which turns into the stop square while recording — two
          identical squares a few pixels apart just made the user guess. */}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('common:voiceInput.cancel')}
        onClick={() => void cancel()}
      >
        <IconX size={16} className="text-muted-foreground" />
      </Button>
    </div>
  )

  return (
    <AnimatePresence initial={false}>
      {active && (
        <VoiceRecordingPanel key={threadKey}>{bar}</VoiceRecordingPanel>
      )}
    </AnimatePresence>
  )
})

export default VoiceRecordingBar
