import { createContext, useContext } from 'react'
import type { EngineOption } from '@/lib/onboarding/engines'
import type { HardwareModel } from '@/lib/onboarding/hardware-models'
import type {
  OnboardingChoice,
  StudioDestination,
} from '@/stores/onboarding-store'
import type { OnboardingJob } from '@/lib/onboarding/jobs'

export type SetupSelection = {
  choice: OnboardingChoice
  engines: EngineOption[]
}
export type SetupActions = {
  pick: (selection: SetupSelection) => void
  hardware: (model: HardwareModel, installed: boolean) => void
  open: (
    destination: StudioDestination,
    options: {
      download: boolean
      providerName?: string
      job?: OnboardingJob
    }
  ) => void
  quants: Map<string, string>
}
export const SetupContext = createContext<SetupActions | null>(null)
export function useHubSetup() {
  return useContext(SetupContext)
}
