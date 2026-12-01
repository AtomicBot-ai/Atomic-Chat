import { useState } from 'react'
import { Upload } from 'lucide-react'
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
  const label = t('hub:loras.import')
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
    const base = picked?.models.find((m) => m.model === selected)
    if (!picked || !base || busy) return
    setBusy(true)
    setError('')
    try {
      const row = await loras.importFile(picked.path, base)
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
        variant="import"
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
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <p className="break-all text-sm">
            {picked?.path.split(/[\\/]/).pop()}
          </p>
          {picked?.models.length ? (
            <label className="grid min-w-0 gap-2 text-sm">
              {t('hub:loras.base')}
              <select
                className="h-9 w-full min-w-0 rounded border border-input bg-background px-2"
                value={selected}
                disabled={busy}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="" disabled>
                  {t('hub:loras.choose')}
                </option>
                {picked.models.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model} · {t('hub:loras.' + m.mode)}
                  </option>
                ))}
              </select>
            </label>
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
