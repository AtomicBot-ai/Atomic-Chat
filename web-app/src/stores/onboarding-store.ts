import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { ONBOARDING_FLOW } from '@/lib/onboarding/steps'
import { localStorageKey } from '@/constants/localStorage'
import type { OnboardingJob, OnboardingJobPhase } from '@/lib/onboarding/jobs'
import type {
  OnboardingStepId,
  OnboardingVariant,
} from '@/lib/onboarding/steps'

/**
 * Where a first run stands:
 * - `active`: the setup screen is the user's place, including after a relaunch;
 * - `handedOff`: they are in the app while its downloads finish, with a way
 *   back to setup;
 * - `finished`: nothing of the run is left on screen.
 */
export type OnboardingPhase = 'idle' | 'active' | 'handedOff' | 'finished'

export type StudioDestination = 'images' | 'video' | 'audio' | 'provider'
export type OnboardingDestination =
  | 'chat'
  | 'endpoint'
  | 'agents'
  | StudioDestination

/** How the chat model was found: offered, in the library, on disk, built in. */
export type OnboardingChoiceSource = 'download' | 'library' | 'scan' | 'builtin'

export type OnboardingChoice = {
  /** The device build required by this Prism file; null when none was offered. */
  prismBuild?: string | null
  hardwareModels?: import('@/lib/onboarding/hardware-models').HardwareModel[]
  pendingDownload?: import('@/lib/onboarding/start-download').OnboardingDownload
  atomicEngineFile?: boolean
  source: OnboardingChoiceSource
  /** The provider the model answers from once it is ready. */
  provider: string
  /** What the row was picked by: a catalog quant, a library id or a file path. */
  modelId: string
  title: string
  /** The provider model ids it can register under (`lib/onboarding/jobs`). */
  matchIds: string[]
}

export type OnboardingPermissionResult = 'granted' | 'denied'

/** The hints a server handoff shows on the real Server pages. */
export type OnboardingGuide = { path: 'endpoint' | 'agents'; hint: number }

type OnboardingData = {
  engineSetup: {
    option: import('@/lib/onboarding/engines').EngineOption
    status: 'running' | 'failed' | 'environment'
    error?: string
  } | null
  variant: OnboardingVariant
  phase: OnboardingPhase
  step: OnboardingStepId | null
  startedAt: number | null
  choice: OnboardingChoice | null
  selectedEngine: string | null
  engineProvider: string | null
  selectedModelKey: string | null
  jobs: OnboardingJob[]
  permissions: Partial<Record<string, OnboardingPermissionResult>>
  /**
   * Cloud providers connected on the cloud step, in the order they were. The
   * first one is where a run that leaves without a local model lands.
   */
  clouds: string[]
  destination: OnboardingDestination | null
  guide: OnboardingGuide | null
  /** The download panel shown after the handoff was closed. */
  panelDismissed: boolean
}

type OnboardingState = OnboardingData & {
  /** Starts a run; a run already under way resumes instead. */
  begin: (variant: OnboardingVariant, step: OnboardingStepId) => void
  goTo: (step: OnboardingStepId) => void
  choose: (choice: OnboardingChoice | null) => void
  selectModelOption: (key: string) => void
  /**
   * Adds a job — a chat model at the front, anything else at the end — or
   * replaces the one with the same key in its place.
   */
  enqueue: (job: OnboardingJob) => void
  dequeue: (key: string) => void
  setJobPhase: (key: string, phase: OnboardingJobPhase) => void
  setPermission: (id: string, result: OnboardingPermissionResult) => void
  /** Notes a provider connected during the run; once, however often. */
  connectCloud: (provider: string) => void
  handOff: (destination: OnboardingDestination) => void
  /** "Back to setup" after a handoff. */
  reopen: () => void
  setGuide: (guide: OnboardingGuide | null) => void
  dismissPanel: () => void
  finish: () => void
  reset: () => void
}

const initialData: OnboardingData = {
  engineSetup: null,
  variant: ONBOARDING_FLOW,
  engineProvider: null,
  selectedEngine: null,
  phase: 'idle',
  step: null,
  startedAt: null,
  choice: null,
  selectedModelKey: null,
  jobs: [],
  permissions: {},
  clouds: [],
  destination: null,
  guide: null,
  panelDismissed: false,
}

export const useOnboardingStore = create<OnboardingState>()(
  persist(
    (set) => ({
      ...initialData,
      begin: (variant, step) =>
        set((state) =>
          state.phase === 'idle'
            ? { variant, phase: 'active', step, startedAt: Date.now() }
            : state
        ),
      goTo: (step) => set({ step }),
      choose: (choice) =>
        set({
          choice,
          engineProvider: null,
          selectedEngine: null,
          engineSetup: null,
        }),
      selectModelOption: (selectedModelKey) => set({ selectedModelKey }),
      enqueue: (job) =>
        set((state) => {
          const index = state.jobs.findIndex(
            (existing) => existing.key === job.key
          )
          // The chat model goes first, ahead of image and video jobs queued
          // before it (`media-jobs` steps a running one back), as in the
          // prototype; the rest keep their order.
          if (index < 0) {
            return {
              jobs:
                job.kind === 'chat'
                  ? [job, ...state.jobs]
                  : [...state.jobs, job],
            }
          }
          const jobs = [...state.jobs]
          jobs[index] = job
          return { jobs }
        }),
      dequeue: (key) =>
        set((state) => ({ jobs: state.jobs.filter((job) => job.key !== key) })),
      setJobPhase: (key, phase) =>
        set((state) => ({
          jobs: state.jobs.map((job) =>
            job.key === key ? { ...job, phase } : job
          ),
        })),
      setPermission: (id, result) =>
        set((state) => ({
          permissions: { ...state.permissions, [id]: result },
        })),
      connectCloud: (provider) =>
        set((state) =>
          state.clouds.includes(provider)
            ? state
            : { clouds: [...state.clouds, provider] }
        ),
      handOff: (destination) =>
        set({
          phase: 'handedOff',
          destination,
          guide:
            destination === 'endpoint' || destination === 'agents'
              ? { path: destination, hint: 0 }
              : null,
          panelDismissed: false,
        }),
      reopen: () =>
        set((state) =>
          state.phase === 'handedOff' ? { phase: 'active' } : state
        ),
      setGuide: (guide) => set({ guide }),
      dismissPanel: () => set({ panelDismissed: true }),
      finish: () => set({ phase: 'finished', guide: null }),
      reset: () => set(initialData),
    }),
    {
      name: localStorageKey.onboarding,
      storage: createJSONStorage(() => localStorage),
      version: 3,
      migrate: (persisted) => {
        const saved = persisted as OnboardingData & {
          modelEngine?: string
          modelSelections?: Record<string, string>
        }
        const { modelEngine, modelSelections, ...state } = saved
        return {
          ...state,
          variant: ONBOARDING_FLOW,
          step:
            state.phase === 'active' || state.phase === 'handedOff'
              ? state.choice
                ? 'engine'
                : 'model'
              : null,
          engineProvider: null,
          selectedModelKey:
            saved.selectedModelKey ??
            (modelEngine ? modelSelections?.[modelEngine] : null) ??
            null,
        }
      },
      partialize: (state): OnboardingData => ({
        // No installer survives a process exit. Offer an explicit retry on relaunch.
        engineSetup:
          state.engineSetup && state.phase === 'handedOff'
            ? { option: state.engineSetup.option, status: 'failed' }
            : null,
        variant: state.variant,
        engineProvider: state.engineProvider,
        selectedEngine: state.selectedEngine,
        phase: state.phase,
        step: state.step,
        startedAt: state.startedAt,
        choice: state.choice,
        selectedModelKey: state.selectedModelKey,
        jobs: state.jobs,
        permissions: state.permissions,
        clouds: state.clouds,
        destination: state.destination,
        guide: state.guide,
        panelDismissed: state.panelDismissed,
      }),
    }
  )
)
