import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useSplashSourceRemoval } from '@/hooks/useSplashSourceRemoval'
import { splashSourceBindings } from '@/services/splash/bindings'
import { detachSplashBinding } from '@/services/splash/install'
import { SplashSourceWarning } from '@/containers/hub/SplashSourceWarning'
import { useServiceHub } from '@/hooks/useServiceHub'
import { isManagedProvider, managedEngines } from '@/lib/managed-engines'
import { deleteLocalModel } from '@/lib/model-deletion'
import { formatBytes } from '@/lib/utils'

import { IconTrash } from '@/components/icons/tabler'

import { useState, useEffect } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/react-i18next-compat'

type DialogDeleteModelProps = {
  provider: ModelProvider
  modelId?: string
}

export const DialogDeleteModel = ({
  provider,
  modelId,
}: DialogDeleteModelProps) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const serviceHub = useServiceHub()
  const providers = useModelProvider((state) => state.providers)
  const selectedModel = provider.models.find(({ id }) => id === selectedModelId)
  const owner = selectedModel?.splash?.owner
  const ownedSplashModel = owner?.provider === 'splash'
  const sourceId = ownedSplashModel ? owner.model_id : selectedModelId
  const binding = ownedSplashModel ? undefined : selectedModel?.splash
  const dependents = binding ? [] : splashSourceBindings(providers, provider.provider, sourceId)

  const { preview, loading, error: previewError } = useSplashSourceRemoval(
    open && !binding, provider.provider, sourceId
  )
  const action = binding ? t('hub:splash.detach') : t('providers:deleteModel.delete')
  const requiresPreview = ownedSplashModel || dependents.length > 0

  const removeModel = async () => {
    setDeleting(true)
    try {
      if (binding) {
        await detachSplashBinding(binding)
        useModelProvider.getState().setProviders(await serviceHub.providers().getProviders())
        setOpen(false)
        return
      }
      const report = await deleteLocalModel(
        serviceHub,
        sourceId,
        provider.provider,
        ...(preview ? [preview] as const : [])
      )
      setOpen(false)
      toast.success(
        t('providers:deleteModel.title', { modelId: selectedModelId }),
        {
          id: `delete-model-${selectedModelId}`,
          description: report
            ? t('providers:deleteModel.successFreed', {
                modelId: selectedModelId,
                size: formatBytes(report.freedBytes),
              })
            : t('providers:deleteModel.success', {
                modelId: selectedModelId,
              }),
        }
      )
    } catch (error) {
      // Previously this rejection was dropped on the floor while the model had
      // already been removed from the cache: the row vanished, the weights
      // stayed, and it reappeared on the next provider refresh.
      console.error('[DialogDeleteModel] deleteModel failed:', error)
      toast.error(
        t('providers:deleteModel.title', { modelId: selectedModelId }),
        {
          id: `delete-model-${selectedModelId}`,
          description: error instanceof Error ? error.message : String(error),
        }
      )
    } finally {
      setDeleting(false)
    }
  }

  // Initialize with the provided model ID or the first model if available
  useEffect(() => {
    if (modelId) {
      setSelectedModelId(modelId)
    } else if (provider.models && provider.models.length > 0) {
      setSelectedModelId(provider.models[0].id)
    }
  }, [provider, modelId])

  if (!selectedModel) {
    return null
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !deleting && setOpen(next)}>
      <DialogTrigger asChild>
        <div
          className="size-6 cursor-pointer flex items-center justify-center rounded transition-all duration-200 ease-in-out"
          title={action}
          aria-label={action}
        >
          <IconTrash size={18} className="text-muted-foreground" />
        </div>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {binding ? t('hub:splash.detach') : t('providers:deleteModel.title', { modelId: selectedModel.id })}
          </DialogTitle>
          <DialogDescription>
            {binding ? t('hub:splash.detachDescription', { variant: binding.variant_id })
              : t('providers:deleteModel.description')}
          </DialogDescription>
        </DialogHeader>
        <SplashSourceWarning
          bindings={preview?.maintenance.dependencies ?? dependents}
          included={!!preview}
          loading={loading}
          error={previewError}
        />
        {isManagedProvider(provider.provider) && (
          // One copy in the shared store serves every managed engine (spec `vllm-desktop`).
          <p className="text-sm text-muted-foreground">
            {t('providers:deleteModel.managedShared', {
              engines: managedEngines()
                .map((engine) => engine.label)
                .join(', '),
            })}
          </p>
        )}

        <DialogFooter className="mt-2">
          <DialogClose asChild>
            <Button variant="ghost" size="sm" disabled={deleting}>
              {t('providers:deleteModel.cancel')}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            size="sm"
            onClick={removeModel}
            disabled={deleting || loading || !!previewError || (!preview && requiresPreview)}
            aria-busy={deleting}
            autoFocus
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
