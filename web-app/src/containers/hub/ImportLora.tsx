import { useId, useState } from 'react'
import { ChevronDown, Upload } from '@/components/icons/lucide'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { getServiceHub } from '@/hooks/useServiceHub'
import {
  loras,
  loraError,
  type LoraImportModel,
  type Lora,
} from '@/services/loras'

export function ImportLora({
  model,
  onImported,
}: {
  model?: string
  onImported: (row: Lora) => void
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<{
    path: string
    models: LoraImportModel[]
  }>()
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = t('hub:import.button')
  const baseId = useId()
  const current = picked?.models.find((m) => m.model === selected)
  const modelLabel = (m: LoraImportModel) =>
    m.model + ' · ' + t('hub:loras.' + m.mode)
  const triggerText = current ? modelLabel(current) : t('hub:loras.choose')
  async function pick() {
    setBusy(true)
    setError('')
    try {
      const path = await getServiceHub()
        .dialog()
        .open({
          multiple: false,
          directory: false,
          filters: [{ name: 'LoRA', extensions: ['gguf', 'safetensors'] }],
        })
      if (typeof path !== 'string') return
      const format = path.split('.').pop()?.toLowerCase()
      if (format !== 'gguf' && format !== 'safetensors')
        throw new Error(t('hub:loras.unsupported'))
      const models = await loras.importModels(format)
      setPicked({ path, models })
      setSelected(
        models.find((m) => m.model === model)?.model ??
          (models.length === 1 ? models[0].model : '')
      )
    } catch (e) {
      toast.error(loraError(e))
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    if (!picked || !current || busy) return
    setBusy(true)
    setError('')
    try {
      const row = await loras.importFile(picked.path, current)
      onImported(row)
      setPicked(undefined)
    } catch (e) {
      setError(loraError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="default"
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={() => void pick()}
      >
        <Upload size={14} />
        <span className="hub-toolbar-label">{label}</span>
      </Button>
      <Dialog
        open={!!picked}
        onOpenChange={(open) => {
          if (!open && !busy) setPicked(undefined)
        }}
      >
        <DialogContent className="border-0 rounded-2xl" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t('hub:loras.import')}</DialogTitle>
          </DialogHeader>
          <p className="break-all text-sm">
            {picked?.path.split(/[\\/]/).pop()}
          </p>
          {picked?.models.length ? (
            <div className="grid min-w-0 gap-2 text-sm">
              <label htmlFor={baseId}>{t('hub:loras.base')}</label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id={baseId}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full min-w-0 justify-between"
                    disabled={busy}
                    aria-label={t('hub:loras.base') + ', ' + triggerText}
                  >
                    <span className="truncate">{triggerText}</span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-(--radix-dropdown-menu-trigger-width)"
                >
                  <DropdownMenuRadioGroup
                    value={selected}
                    onValueChange={setSelected}
                  >
                    {picked.models.map((m) => (
                      <DropdownMenuRadioItem key={m.model} value={m.model}>
                        <span className="min-w-0 break-all">
                          {modelLabel(m)}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : (
            <p role="status">{t('hub:loras.noBases')}</p>
          )}
          {error && (
            <p role="alert" className="break-words text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setPicked(undefined)}
            >
              {t('common:cancel')}
            </Button>
            <Button disabled={!selected || busy} onClick={() => void submit()}>
              {t(busy ? 'hub:loras.importing' : 'hub:loras.import')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
