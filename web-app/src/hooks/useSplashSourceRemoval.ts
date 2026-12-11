import { useEffect, useState } from 'react'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  splashRemovalOwner,
  type SplashRemovalPreview,
  previewSplashSourceRemoval,
} from '@/services/splash/install'

type Result = {
  key: string
  preview?: SplashRemovalPreview
  error?: string
}

/** Read the impact from core, including readers reached through shared files. */
export function useSplashSourceRemoval(open: boolean, provider?: string, modelId?: string) {
  const hasSplashBindings = useModelProvider((state) =>
    state.providers.some((entry) => entry.provider === 'splash' &&
      entry.models.some((model) => !!model.splash))
  )
  const shouldCheck = open && (hasSplashBindings || provider === 'splash')
  const owner = shouldCheck && provider && modelId ? splashRemovalOwner(provider, modelId) : undefined
  const key = owner && JSON.stringify(owner)
  const [result, setResult] = useState<Result>()

  useEffect(() => {
    setResult(undefined)
    if (!key || !provider || !modelId) return
    const requestOwner = splashRemovalOwner(provider, modelId)
    if (!requestOwner) return
    let current = true
    void previewSplashSourceRemoval(requestOwner).then(
      (preview) => { if (current) setResult({ key, preview }) },
      (error: unknown) => { if (current) setResult({ key, error: String(error) }) }
    )
    return () => { current = false }
  }, [key, provider, modelId])

  return {
    preview: result?.key === key ? result?.preview : undefined,
    error: result?.key === key ? result?.error : undefined,
    loading: key !== undefined && result?.key !== key,
  }
}
