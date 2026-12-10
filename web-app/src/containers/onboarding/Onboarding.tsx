import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { localStorageKey } from '@/constants/localStorage'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  captureOnboardingStepLeft,
  captureOnboardingStepShown,
  markOnboardingInFlight,
} from '@/lib/onboarding-telemetry'
import { handOffOnboarding } from '@/lib/onboarding/handoff'
import { ONBOARDING_FLOW } from '@/lib/onboarding/steps'
import { cn } from '@/lib/utils'
import { useFeatureDiscovery } from '@/stores/feature-discovery'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { DownloadStrip } from './DownloadStrip'
import { EngineStep } from './steps/EngineStep'
import { ModelStep } from './steps/ModelStep'
import './onboarding.css'

export function Onboarding() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const phase = useOnboardingStore((state) => state.phase)
  const saved = useOnboardingStore((state) => state.step)
  const step = saved === 'engine' ? 'engine' : 'model'
  const index = step === 'model' ? 1 : 2
  const content = useRef<HTMLDivElement>(null)
  const shownAt = useRef(0)

  useEffect(() => {
    const run = useOnboardingStore.getState()
    if (run.phase === 'idle') run.begin(ONBOARDING_FLOW, 'model')
    if (run.phase === 'handedOff') run.reopen()
  }, [])

  useEffect(() => {
    if (phase !== 'active') return
    shownAt.current = Date.now()
    captureOnboardingStepShown({
      step,
      stepIndex: index,
      stepCount: 2,
      variant: ONBOARDING_FLOW,
    })
    markOnboardingInFlight(
      step,
      useOnboardingStore.getState().startedAt ?? shownAt.current,
      ONBOARDING_FLOW
    )
    content.current?.querySelector('h1')?.focus()
  }, [step, index, phase])

  const leave = (action: string) => {
    captureOnboardingStepLeft({
      step,
      action,
      durationMs: Date.now() - shownAt.current,
      variant: ONBOARDING_FLOW,
    })
  }
  const advance = (action = 'continue') => {
    leave(action)
    useOnboardingStore.getState().goTo('engine')
  }
  const finish = (provider: string, action: string) => {
    if (useOnboardingStore.getState().phase !== 'active') return
    leave(action)
    useOnboardingStore.setState({ engineProvider: provider })
    localStorage.setItem(
      localStorageKey.llamacppOnboardingDone,
      provider === 'llamacpp-upstream' && !action.startsWith('install_')
        ? 'keep_bundled'
        : 'done'
    )
    localStorage.removeItem('llama_cpp_better_backend_recommendation')
    useFeatureDiscovery.getState().enable()
    handOffOnboarding({ destination: 'chat', stepReached: 'engine', navigate })
  }

  return (
    <div
      className={cn('ob-shell', IS_MACOS && 'ob-shell-titlebar')}
      data-testid="onboarding"
    >
      {IS_MACOS && <div className="ob-titlebar" data-tauri-drag-region />}
      <main className="ob-main">
        <DownloadStrip />
        <div
          ref={content}
          className={cn(
            'ob-content ob-model-step',
            step === 'engine' && 'ob-engine-step'
          )}
        >
          <p className="ob-note">
            {t('onboarding:progress', { index, count: 2 })}
          </p>
          {step === 'model' ? (
            <ModelStep next={advance} />
          ) : (
            <EngineStep
              finish={finish}
              back={() => {
                leave('back')
                useOnboardingStore.getState().goTo('model')
              }}
            />
          )}
        </div>
        {step === 'model' && (
          <footer className="ob-footer">
            <div className="ob-footer-row">
              <button
                type="button"
                data-testid="onboarding-skip"
                className="ob-text"
                onClick={() => advance('skip_model')}
              >
                {t('onboarding:skipModel')}
              </button>
            </div>
          </footer>
        )}
      </main>
    </div>
  )
}
