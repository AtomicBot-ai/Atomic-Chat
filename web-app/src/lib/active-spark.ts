import { useHardware } from '@/hooks/useHardware'
import { sparkMemory, installedSparkProfile } from './rtx-spark'

export function activeSparkProfile(
  provider: string,
  model?: Pick<Model, 'id' | 'rtxSparkRecipe'> | null
) {
  if (!model?.rtxSparkRecipe) return
  return installedSparkProfile(
    sparkMemory(useHardware.getState().hardwareData),
    provider,
    model
  )
}
