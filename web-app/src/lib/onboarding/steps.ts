/** Includes historical step names used by saved downloads and handoff telemetry. */
export type OnboardingStepId =
  | 'welcome'
  | 'backend'
  | 'model'
  | 'engine'
  | 'permissions'
  | 'cloud'
  | 'media'
  | 'account'
  | 'purpose'
  | 'server'
  | 'wait'

export const ONBOARDING_FLOW = 'model_engine' as const
export type OnboardingVariant =
  | typeof ONBOARDING_FLOW
  | 'full'
  | 'model_only'
  | 'none'

/** What the machine and the build offer, for the steps that depend on it. */
export type StepContext = {
  /** Windows or Linux: the llama.cpp GPU backend is picked on first run. */
  winOrLinux: boolean
  /** That backend step already ran (`llama_cpp_onboarding_done`). */
  backendStepDone: boolean
  /** Permissions this platform can actually ask for. */
  permissionRows: number
  cloudProviders: number
  /** Image/video models this machine can run. */
  mediaCards: number
  /** The build ships the local API server. */
  localApiServer: boolean
  /** The build offers an Atomic Chat account (`PlatformFeature.ACCOUNTS`). */
  accounts: boolean
}
