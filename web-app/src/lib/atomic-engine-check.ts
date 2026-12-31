import { invoke } from '@tauri-apps/api/core'
import { findAtomicModel, hasR2, isDeepSeek1214, requiresR2 } from './atomic-engine-model-id'

export type AtomicEngineModelCheck = {
  id: string
  runtime?: string
  r2Available?: boolean
  capabilities?: { vision?: boolean }
  activeContextLength?: number
  r2ContextLength?: number
}

export const checkAtomicEngineModel = (modelId?: string) =>
  invoke<{ quants: string[]; models?: AtomicEngineModelCheck[] }>('atomic_core_call', {
    method: 'POST',
    path: '/models/atomic-engine/check',
    body: modelId ? { model_id: modelId } : {},
  })

export async function checkDeepSeek1214(modelId: string) {
  if (!isDeepSeek1214(modelId)) return
  const { models } = await checkAtomicEngineModel(modelId)
  return findAtomicModel(models ?? [], modelId)
}

// Check the served route again for sessions started outside the extension.
// A legacy Core may still have an IQ2_XXS model running on Maya.
export async function servedDeepSeek(provider: string, id: string) {
  if (provider !== 'atomic-engine' || !isDeepSeek1214(id)) return
  const model = await checkDeepSeek1214(id)
  if (hasR2(model) || (model?.runtime === 'maya-ds4' && !requiresR2(id))) return model
  throw new Error('Cannot confirm a supported DeepSeek 1214 runtime.')
}
