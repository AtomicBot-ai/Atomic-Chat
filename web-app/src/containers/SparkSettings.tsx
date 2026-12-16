import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { samplingFlags } from '@/lib/rtx-spark'
import type { SparkProfile, SparkValues } from '@/lib/rtx-spark-profiles'
import { restartLocalModel } from '@/utils/restartLocalModel'

const cacheTypes = [
  'f32',
  'f16',
  'bf16',
  'q8_0',
  'q4_0',
  'q4_1',
  'iq4_nl',
  'q5_0',
  'q5_1',
]
const choices: Record<string, string[]> = {
  '-fa': ['on', 'off'],
  '-lzm': ['on', 'off'],
  '--fit': ['on', 'off'],
  '--cache-type-k': cacheTypes,
  '--cache-type-v': cacheTypes,
  '--chat-template-kwargs': [
    '{"enable_thinking":true}',
    '{"enable_thinking":false}',
  ],
}
const upstream = 'llamacpp-upstream'

export function SparkSettings({
  model,
  profile,
  disabled,
}: {
  model: Model
  profile: SparkProfile
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const hub = useServiceHub()
  const [changes, setChanges] = useState<SparkValues>(
    model.sparkOverrides ?? {}
  )
  const [saving, setSaving] = useState(false)
  const flags = { ...profile.flags, ...changes }
  const set = (flag: string, value: string | boolean) => {
    const next = { ...changes, [flag]: value }
    if (value === '' || value === profile.flags[flag]) delete next[flag]
    setChanges(next)
  }
  async function save(values: SparkValues) {
    const store = useModelProvider.getState()
    const provider = store.getProviderByName(upstream)
    const current = provider?.models.find((m) => m.id === model.id)
    if (!provider || current?.rtxSparkRecipe !== profile.recipe) return
    setSaving(true)
    try {
      store.updateProvider(upstream, {
        models: provider.models.map((m) =>
          m.id === model.id ? { ...m, sparkOverrides: values } : m
        ),
      })
      setChanges(values)
      const changed = Object.keys({
        ...current.sparkOverrides,
        ...values,
      }).some((k) => current.sparkOverrides?.[k] !== values[k])
      if (
        changed &&
        (await hub.models().getActiveModels(upstream)).includes(model.id)
      )
        await restartLocalModel(hub, upstream, model.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  const field = (key: string) => {
    const value = flags[key]
    const options =
      key === '--spec-type'
        ? [String(profile.flags[key]), 'none']
        : choices[key]
    const isPath = key === '--spec-draft-model'
    const inputClass =
      'min-w-0 w-28 rounded border border-secondary bg-secondary/30 px-2 py-1 text-right text-xs'
    const label =
      key === '--ctx-size'
        ? t('assistants:contextSize')
        : key === '--temp'
          ? t('chat:runSettings.temperature')
          : key
    return (
      <label
        key={key}
        className="flex items-center justify-between gap-2 text-xs"
        title={key}
      >
        <span className="min-w-0 break-words">{label}</span>
        {key === '--spec-draft-backend-sampling' ? (
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => set(key, e.target.checked)}
          />
        ) : options ? (
          <select
            className={inputClass}
            value={String(value ?? '')}
            onChange={(e) => set(key, e.target.value)}
          >
            {profile.flags[key] === undefined && <option value="">—</option>}
            {options.map((v) => (
              <option key={v} value={v}>
                {key === '--chat-template-kwargs'
                  ? String(JSON.parse(v).enable_thinking)
                  : v}
              </option>
            ))}
          </select>
        ) : (
          <input
            className={inputClass}
            type={isPath ? 'text' : 'number'}
            min={
              isPath || samplingFlags[key]
                ? undefined
                : key.endsWith('ngl')
                  ? 0
                  : 1
            }
            step={samplingFlags[key] ? 'any' : 1}
            placeholder={isPath ? 'spark-draft.gguf' : '—'}
            value={value === '{draft}' ? '' : String(value ?? '')}
            onChange={(e) => setChanges({ ...changes, [key]: e.target.value })}
            onBlur={(e) => set(key, e.target.value)}
          />
        )}
      </label>
    )
  }
  const basic = ['--ctx-size', '--temp']
  const advanced = new Set([
    ...Object.keys(profile.flags),
    ...Object.keys(choices),
    '-ngl',
    '--spec-draft-ngl',
    '--spec-draft-backend-sampling',
  ])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void save(
          Object.fromEntries(
            Object.entries(changes).filter(
              ([k, v]) => v !== '' && v !== profile.flags[k]
            )
          )
        )
      }}
    >
      <fieldset className="min-w-0 space-y-3" disabled={disabled || saving}>
        {basic.map(field)}
        <details className="space-y-3">
          <summary className="cursor-pointer text-xs">
            {t('assistants:paramCategory.sampling')}
          </summary>
          {Object.keys(samplingFlags)
            .filter((k) => !basic.includes(k))
            .map(field)}
        </details>
        <details className="space-y-3">
          <summary className="cursor-pointer text-xs">
            {t('chat:runSettings.advancedSettings')}
          </summary>
          <p className="text-xs text-muted-foreground">
            {t('chat:runSettings.advancedSettingsHint')}
          </p>
          {[...advanced]
            .filter(
              (k) =>
                !basic.includes(k) &&
                !samplingFlags[k] &&
                (!k.startsWith('--spec-draft') ||
                  flags['--spec-type'] !== 'none')
            )
            .map(field)}
        </details>
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => void save({})}
          >
            {t('common:reset')}
          </Button>
          <Button size="sm" type="submit">
            {t('common:save')}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}
