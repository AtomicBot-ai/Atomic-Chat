import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useTransition,
} from 'react'
import { toast } from 'sonner'
import { ArrowLeft } from '@/components/icons/setup'
import {
  activateOnboardingEngine,
  installOnboardingEngine,
} from '@/lib/onboarding/install-engine'
import {
  recommendedLlama,
  resolveEngines,
} from '@/lib/onboarding/resolve-engines'
import { hardwareModelInfo } from '@/lib/onboarding/hardware-models'
import {
  SetupContext,
  type SetupActions,
  type SetupSelection,
} from './SetupContext'
import { SetupEnginePicker } from './SetupEnginePicker'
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
import { useOnboardingStore } from '@/stores/onboarding-store'
import { DownloadStrip } from './DownloadStrip'
import { EngineStep } from './steps/EngineStep'
import { ModelStep } from './steps/ModelStep'
import './onboarding.css'

const Hub = lazy(async () => ({
  default: (await import('@/routes/hub/index')).EmbeddedHub,
}))

export function Onboarding() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const phase = useOnboardingStore((state) => state.phase)
  const saved = useOnboardingStore((state) => state.step)
  const [mode, setMode] = useState<'simple' | 'advanced'>('simple')
  const [visited, setVisited] = useState(false)
  const [openingHub, startOpeningHub] = useTransition()
  const [selection, setSelection] = useState<SetupSelection | null>(null)
  const [quants] = useState(() => new Map<string, string>())
  const [busy, setBusy] = useState(false)
  const llama = useRef<ReturnType<typeof recommendedLlama> | null>(null)
  // Older versions could leave a transfer running before the engine step.
  const [resuming] = useState(
    () => saved === 'engine' || useOnboardingStore.getState().jobs.length > 0
  )
  const step = saved === 'engine' || selection ? 'engine' : 'model'
  const index = step === 'model' ? 1 : 2
  const content = useRef<HTMLDivElement>(null)
  const shownAt = useRef(0)

  useEffect(() => {
    const run = useOnboardingStore.getState()
    llama.current ??= recommendedLlama()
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
    content.current
      ?.querySelector<HTMLElement>(
        '[data-visible=true] h1, [data-visible=true] input[type=search]'
      )
      ?.focus()
  }, [step, index, phase, mode])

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
      // Automatic fallback (including a failed probe) is not an opt-out.
      provider === 'llamacpp-upstream' &&
        !action.startsWith('install_') &&
        (resuming ||
          selection?.engines.some((e) => e.id === provider && e.install))
        ? 'keep_bundled'
        : 'done'
    )
    localStorage.removeItem('llama_cpp_better_backend_recommendation')
    handOffOnboarding({
      destination: 'chat',
      stepReached: step,
      navigate,
      downloadStarted:
        useOnboardingStore.getState().choice?.source === 'download' ||
        undefined,
    })
  }

  const start = ({ choice, engines }: SetupSelection) => {
    const engine = engines[0]
    const run = useOnboardingStore.getState()
    if (!engine || run.phase !== 'active') return
    run.choose(
      engine.managedRevision || engine.description === 'managed'
        ? { ...choice, provider: engine.id }
        : choice
    )
    if (engine.install || engine.hardwareModel || engine.managedRevision) {
      void installOnboardingEngine(engine, t)
      finish(engine.id, 'install_' + engine.id)
    } else {
      activateOnboardingEngine(engine.id)
      finish(engine.id, 'use_' + engine.id)
    }
  }

  const simpleStart = async (action?: string) => {
    const { choice } = useOnboardingStore.getState()
    if (resuming) return advance(action)
    if (!choice) return
    if (busy) return
    setBusy(true)
    try {
      const engines = await resolveEngines(
        choice,
        true,
        llama.current ?? recommendedLlama()
      )
      const current = useOnboardingStore.getState()
      if (current.phase !== 'active' || current.choice !== choice) return
      if (engines.length) setup.pick({ choice, engines })
      else toast.error(t('onboarding:noEngine'))
    } finally {
      setBusy(false)
    }
  }
  const setup: SetupActions = {
    quants,
    pick: (pick) => {
      if (pick.engines.length === 1) return start(pick)
      if (!pick.engines.length) return
      leave('choose_engine')
      setSelection(pick)
    },
    hardware: (entry, installed) => {
      const { id, name } = hardwareModelInfo(entry)
      start({
        choice: {
          source: installed ? 'library' : 'download',
          provider: entry.provider,
          modelId: id,
          title: name,
          matchIds: [id],
        },
        engines: [
          {
            id: entry.provider,
            description: entry.provider,
            hardwareModel: entry,
          },
        ],
      })
    },
    open: (destination, { job, download, providerName }) => {
      const run = useOnboardingStore.getState()
      if (run.phase !== 'active') return
      leave(download ? 'download' : 'open')
      run.choose(null)
      if (job) run.enqueue(job)
      handOffOnboarding({
        destination,
        providerName,
        downloadStarted: download,
        stepReached: step,
        navigate,
      })
    },
  }

  const skip = () => {
    const run = useOnboardingStore.getState()
    if (run.phase !== 'active') return
    leave('skip_setup')
    if (!resuming) run.choose(null)
    handOffOnboarding({ destination: 'chat', stepReached: step, navigate })
  }
  const advanced = mode === 'advanced'
  const picking = step === 'engine'
  return (
    <div className="ob-shell" data-testid="onboarding">
      <main className="ob-setup" ref={content}>
        <header
          className="ob-setup-nav"
          data-tauri-drag-region={IS_MACOS || undefined}
        >
          {(advanced || selection) && (
            <button
              type="button"
              className="ob-text"
              onClick={() => {
                leave('back')
                if (selection) setSelection(null)
                else setMode('simple')
              }}
            >
              <ArrowLeft size={16} />
              {t(selection ? 'onboarding:back' : 'onboarding:simpleSetup')}
            </button>
          )}
          <button
            type="button"
            className="ob-text"
            data-testid="onboarding-skip"
            onClick={skip}
          >
            {t('onboarding:skipSetup')}
          </button>
        </header>
        {resuming && <DownloadStrip />}
        {(!resuming || !picking) && (
          <div
            className={cn('ob-content ob-model-step', !resuming && 'ob-simple')}
            data-visible={!advanced && !picking}
            inert={busy || openingHub}
            aria-busy={busy || openingHub}
          >
            <ModelStep
              next={simpleStart}
              onAdvanced={
                resuming
                  ? undefined
                  : () => {
                      leave('advanced')
                      startOpeningHub(() => {
                        setVisited(true)
                        setMode('advanced')
                      })
                    }
              }
            />
          </div>
        )}
        {/* Keep this boundary mounted in Simple so React can hold the current
            screen until the lazy Hub is ready, including its navigation. */}
        <Suspense fallback={null}>
          {visited && (
            <div className="ob-hub" data-visible={advanced && !picking}>
              <SetupContext.Provider value={setup}>
                <Hub />
              </SetupContext.Provider>
            </div>
          )}
        </Suspense>
        {selection && (
          <div
            className="ob-content ob-simple ob-pick-engine"
            data-visible="true"
          >
            <SetupEnginePicker
              selection={selection}
              start={(engine) => start({ ...selection, engines: [engine] })}
            />
          </div>
        )}
        {saved === 'engine' && (
          <div
            className="ob-content ob-model-step ob-engine-step"
            data-visible="true"
          >
            <EngineStep
              finish={finish}
              back={() => {
                leave('back')
                useOnboardingStore.getState().goTo('model')
              }}
            />
          </div>
        )}
      </main>
    </div>
  )
}
