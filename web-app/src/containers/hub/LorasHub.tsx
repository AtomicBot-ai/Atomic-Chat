import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { IconPuzzle, IconX } from '@/components/icons/tabler'
import { HubNoResults } from './HubSearch'
import { HubAddonRow } from './HubAddonRow'
import {
  loras,
  loraError,
  useLoraInventoryVersion,
  type Lora,
  type LoraInventory,
} from '@/services/loras'
import { ImportLora } from './ImportLora'
import { HubSearchToolbar } from './HubSearchToolbar'
export function LorasHub({
  tabs,
  model,
  onImported,
  target,
  source,
  q = '',
  onQuery,
  onClear,
}: {
  model?: string
  onImported?: (row: Lora) => void
  tabs?: ReactNode
  source?: string
  target?: string
  q?: string
  onQuery?: (q: string) => void
  onClear?: () => void
}) {
  const { t } = useTranslation()
  const [inventory, setInventory] = useState<LoraInventory>({
    files: [],
    downloads: [],
  })
  const [resolved, setResolved] = useState<{ source: string; target: string }>()
  const modelFilter =
    target ??
    (resolved?.source === source ? resolved?.target : undefined) ??
    source
  const [results, setResults] = useState<Lora[]>([])
  const [searching, setSearching] = useState(false)
  const [partial, setPartial] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [inventoryError, setInventoryError] = useState('')
  const [actionError, setActionError] = useState('')
  const [attempt, retry] = useState(0)
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const version = useLoraInventoryVersion((s) => s.version)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const v = await loras.list()
        if (active) {
          setInventory(v)
          setInventoryError('')
        }
      } catch (e) {
        if (active) setInventoryError(loraError(e))
      }
      if (active) timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [version, attempt])
  useEffect(() => {
    let active = true
    setSearching(true)
    setPartial(false)
    setSearchError('')
    setResults([])
    const timer = setTimeout(async () => {
      try {
        const cached = await loras.search(q, target, false, source)
        if (!active) return
        if (source && cached.target)
          setResolved({ source, target: cached.target })
        setResults(cached.results)
        if (source || target) {
          const bundled = await loras.search(q, target, true, source, true)
          if (!active) return
          if (source && bundled.target)
            setResolved({ source, target: bundled.target })
          setResults(bundled.results)
        }
        const live = await loras.search(q, target, true, source)
        if (active) {
          if (source && live.target)
            setResolved({ source, target: live.target })
          setResults(live.results)
          setPartial(live.partial)
        }
      } catch (e) {
        if (active) setSearchError(loraError(e))
      } finally {
        if (active) setSearching(false)
      }
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [q, source, target, attempt, version])
  async function act(id: string, operation: 'install' | 'cancel' | 'remove') {
    setActionError('')
    setPending((p) => ({ ...p, [id]: true }))
    try {
      await loras[operation](id)
    } catch (e) {
      setActionError(loraError(e))
    } finally {
      setPending((p) => ({ ...p, [id]: false }))
    }
  }
  const local = inventory.files.filter(
    (row) =>
      row.source === 'local' &&
      (!modelFilter ||
        modelFilter.toLowerCase() === row.target.toLowerCase()) &&
      q
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((word) =>
          [row.file, row.target, row.mode]
            .join(' ')
            .toLowerCase()
            .includes(word)
        )
  )
  const rows = [
    ...local,
    ...results.filter(
      (row) =>
        row.source !== 'local' && !local.some((f) => f.sha256 === row.sha256)
    ),
  ]
  const error = actionError || inventoryError || searchError
  const content = (
    <>
      {modelFilter && (
        <Button
          size="sm"
          variant="secondary"
          className="max-w-full"
          aria-label={t('hub:drafters.clear')}
          onClick={onClear}
        >
          <span className="truncate" title={modelFilter}>
            {t('hub:drafters.for', { model: modelFilter })}
          </span>
          <IconX aria-hidden="true" />
        </Button>
      )}
      {(error || partial) && (
        <p role="status" className="break-words text-sm">
          {error || t('hub:drafters.offline')}{' '}
          <Button size="sm" variant="link" onClick={() => retry((n) => n + 1)}>
            {t('hub:drafters.retry')}
          </Button>
        </p>
      )}
      {!!rows.length && (
        <ul className="hub-addon-list">
          {rows.map((row) => {
            const installed = inventory.files.some(
              (f) => f.sha256 === row.sha256
            )
            const job = inventory.downloads.find(
              (d) => d.taskId === 'lora:' + row.sha256
            )
            const action = job ? 'cancel' : installed ? 'remove' : 'install'
            return (
              <HubAddonRow
                key={row.sha256}
                icon={<IconPuzzle size={16} />}
                name={row.repo ?? row.file}
                repo={row.repo}
                size={row.size}
                details={
                  <>
                    <span className="hub-addon-filename" title={row.file}>
                      {row.source === 'local' ? t('hub:loras.local') : row.file}
                    </span>
                    <span>
                      {t('hub:loras.' + row.mode)} ·{' '}
                      {t('hub:drafters.for', { model: row.target })}
                    </span>
                  </>
                }
              >
                {job && (
                  <span className="text-xs tabular-nums">
                    {Math.round(job.percent)}%
                  </span>
                )}
                <Button
                  size="sm"
                  variant={installed && !job ? 'ghost' : 'secondary'}
                  disabled={pending[row.sha256] && !job}
                  onClick={() => void act(row.sha256, action)}
                >
                  {t(
                    job
                      ? 'hub:drafters.cancel'
                      : installed
                        ? 'hub:drafters.remove'
                        : 'hub:drafters.download'
                  )}
                </Button>
              </HubAddonRow>
            )
          })}
        </ul>
      )}
      {!rows.length && !searching && !error && (
        <HubNoResults
          message={t('hub:loras.empty')}
          onClearSearch={q && onQuery ? () => onQuery('') : undefined}
        />
      )}
    </>
  )
  return (
    <div className="flex h-full min-w-0 flex-col">
      <HubSearchToolbar
        value={q}
        onChange={(v) => onQuery?.(v)}
        placeholder={t('hub:loras.search')}
        modelType={tabs}
        controls={
          <ImportLora
            model={model}
            onImported={(row) => {
              setInventory((prev) => ({
                ...prev,
                files: [
                  ...prev.files.filter((f) => f.sha256 !== row.sha256),
                  row,
                ],
              }))
              onImported?.(row)
            }}
          />
        }
        showImport={false}
        busy={searching}
      />
      <div className="hub-addon-results">{content}</div>
    </div>
  )
}
