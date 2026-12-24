import { useEffect, useId, useMemo, useState } from 'react'
import { ChevronDown } from '@/components/icons/lucide'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { installedGgufSource } from '@/lib/installed-model-source'
import { route } from '@/constants/routes'
import {
  loras,
  loraError,
  useLoraInventoryVersion,
  type LoraChoices,
  type LoraMode,
} from '@/services/loras'
export function LoraPicker({
  model,
  mode,
  disabled = false,
  inPopover = false,
}: {
  model: string
  mode: LoraMode
  disabled?: boolean
  inPopover?: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const id = useId()
  const version = useLoraInventoryVersion((s) => s.version)
  const [result, setChoices] = useState<
    LoraChoices & { model: string; mode: LoraMode }
  >()
  const choices =
    result?.model === model && result.mode === mode ? result : undefined
  const source = useMemo(
    () =>
      choices?.source ??
      (choices && mode === 'chat' ? installedGgufSource(model) : undefined),
    [choices, mode, model]
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    loras
      .choices(mode, model)
      .then((v) => {
        if (active) {
          setChoices({ ...v, model, mode })
          setError('')
        }
      })
      .catch((e) => {
        if (active) setError(loraError(e))
      })
    return () => {
      active = false
    }
  }, [mode, model, version, attempt])
  async function select(value: string) {
    if (!choices || disabled || busy || (choices.adapterId ?? '') === value) return
    setBusy(true)
    setError('')
    try {
      await loras.select(mode, model, value || null)
      setChoices({ ...choices, adapterId: value || null })
    } catch (e) {
      setError(loraError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={inPopover ? 'grid min-w-0 gap-2' : 'min-w-0 space-y-1'}>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <label htmlFor={id} className="text-sm text-muted-foreground">
          LoRA
        </label>
        <Button
          variant="link"
          aria-label={
            inPopover
              ? t('chat:runSettings.openInModels') + ' · LoRA'
              : undefined
          }
          size="sm"
          className={
            inPopover
              ? 'min-h-8 px-0 text-xs text-foreground'
              : 'h-auto px-0 text-xs'
          }
          onClick={() =>
            void navigate({
              to: route.hub.index,
              search: {
                category: 'loras',
                model,
                target: choices?.target,
                source,
              },
            })
          }
        >
          {t(inPopover ? 'chat:runSettings.openInModels' : 'hub:loras.find')}
        </Button>
      </div>
      <div className="relative">
        <select
          id={id}
          className="assistant-settings-field h-8 w-full min-w-0 truncate rounded-md border border-input bg-background px-2 text-sm"
          disabled={disabled || busy || !choices?.files.length}
          value={choices?.adapterId ?? ''}
          onChange={(e) => void select(e.target.value)}
        >
          <option value="">
            {t(choices || error ? 'hub:loras.none' : 'common:loading')}
          </option>
          {choices?.files.map((row) => (
            <option key={row.sha256} value={row.sha256}>
              {row.repo ?? t('hub:loras.local')} · {row.file}
            </option>
          ))}
        </select>
        {(inPopover || mode !== 'chat') && (
          <ChevronDown
            aria-hidden
            className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
        )}
      </div>
      {busy && (
        <p role="status" className="text-xs">
          {t('hub:drafters.applying')}
        </p>
      )}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}{' '}
          <Button variant="link" size="sm" onClick={() => retry((n) => n + 1)}>
            {t('hub:drafters.retry')}
          </Button>
        </p>
      )}
    </div>
  )
}
