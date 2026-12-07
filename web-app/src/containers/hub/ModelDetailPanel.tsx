import { useState, type ReactNode } from 'react'
import { ChevronDown, Heart } from 'lucide-react'
import { IconDownload, IconHeart } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ModelLogo } from '@/containers/ModelLogo'
import { DownloadOptionsSelect } from '@/containers/hub/DownloadOptionsSelect'
import { PendingValue } from '@/containers/hub/PendingValue'
import { HuggingFaceRepoLink } from './HuggingFaceRepoLink'
import { FitBadge } from '@/containers/hub/FitBadge'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { HUB_FORMAT_LABELS, listedDeviceQuant, modelDownloadSizeText } from '@/lib/hub-filters'
import {
  hubEngineLabel,
  isAtomicEngineFile,
  type HubEngineId,
} from '@/lib/hub-model-engines'
import { hubRepoId, type HubModelFacts } from '@/lib/hub-model-facts'
import { foundryLocalOf } from '@/lib/foundry-local/hub'
import { liteRtLmOf } from '@/lib/litert-lm/hub'
import { geniexOf } from '@/lib/geniex/hub'
import type { UnservedCheckpoint } from '@/lib/managed-engine/hub-state'
import { hubKey, type ManagedEngine } from '@/lib/managed-engines'
import { formatDownloads, formatTimeAgo, quantFit, residentWeightBytes } from '@/lib/model-card'
import { cn } from '@/lib/utils'
import type { CatalogModel } from '@/services/models/types'

/**
 * Where a model comes from, as the expanded row links it: its Hugging Face
 * page, or for a Foundry Local model the catalog it was listed from, which has
 * no page of its own to open. A LiteRT-LM model's repository is on Hugging
 * Face, named with the list it came from.
 */
function SourceLink({ model }: { model: CatalogModel }) {
  const { t } = useTranslation()
  if (model.strata) {
    return <span className="text-xs text-muted-foreground">Strata</span>
  }
  const foundry = foundryLocalOf(model)
  const liteRt = liteRtLmOf(model)
  const geniex = geniexOf(model)
  // A variant found on disk: its model.yml names no list to link, only that it is here.
  if (liteRt?.origin === 'installed') {
    return (
      <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-muted-foreground">
        <img src="/images/model-provider/litert-lm.svg" alt="" className="size-4" />
        {t('hub:liteRtLm.downloaded')}
      </span>
    )
  }
  // A GenieX model on disk, or an AI Hub bundle (Qualcomm's S3 has no page to open): no link.
  if (geniex && (geniex.origin === 'installed' || geniex.kind === 'qairt')) {
    return (
      <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-muted-foreground">
        <img src="/images/model-provider/geniex.svg" alt="" className="size-4" />
        {t(geniex.origin === 'installed' ? 'hub:geniex.downloaded' : 'hub:geniex.aiHub')}
      </span>
    )
  }
  if (foundry) {
    return (
      <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-muted-foreground">
        <img
          src="/images/model-provider/foundry-local.svg"
          alt=""
          className="size-4"
        />
        {foundry.origin === 'microsoft'
          ? t('hub:foundryLocal.microsoftCatalog')
          : t('hub:foundryLocal.curated')}
      </span>
    )
  }
  if (model.is_fastflowlm || model.fastflowlm)
    return (
      <span className="inline-flex h-9 shrink-0 items-center rounded-full border border-border px-3 text-xs text-muted-foreground">
        FastFlowLM
      </span>
    )
  return (
    <HuggingFaceRepoLink
      repo={liteRt?.repo ?? geniex?.gguf?.repo ?? hubRepoId(model)}
      label={
        liteRt
          ? t(liteRt.origin === 'curated' ? 'hub:liteRtLm.curated' : 'hub:liteRtLm.huggingFace')
          : geniex
            ? t(geniex.origin === 'curated' ? 'hub:geniex.curated' : 'hub:geniex.huggingFace')
            : undefined
      }
    />
  )
}

export type ModelDetailPanelProps = {
  atomicSelected?: boolean
  model: CatalogModel
  onStrataVariantChange?: (id: string) => void
  /** The row's display name: the pick's title, the Foundry name or the repo's. */
  name: string
  /** Curated metadata when the row came from staff picks. */
  pickIcon?: string
  facts: HubModelFacts
  /** The Format value, when the row's differs from the facts' format. */
  formatLabel?: string
  /** A linked safetensors checkpoint no engine here serves: a note in place of download options. */
  unserved?: UnservedCheckpoint<ManagedEngine>
  /** Hugging Face's parameter count is on its way: the row's own, shown the same here. */
  paramsLoading?: boolean
  /** The Hugging Face card with the sizes and download options is on its way. */
  cardLoading?: boolean
  /** The row's engines this machine offers. */
  engines: readonly HubEngineId[]
  /** Memory budget in bytes; 0 hides the fit indicators. */
  budgetBytes: number
  liked: boolean
  onToggleLike: () => void
  onFindLoras?: (source: string) => void
  onFindDspark?: (source: string) => void
  onCollapse: () => void
  className?: string
}

/**
 * The open row of the Hub's local models table: the model's name with its
 * heart and source, what is known about it, and what can be downloaded — or,
 * for a linked checkpoint no engine here serves, what it runs on.
 *
 * Its facts are the row's, so opening a row changes no number. What is still
 * on its way (Hugging Face's parameter count, a feed row's card with sizes and
 * download options) shows as a placeholder of its size rather than appearing
 * later and moving the rest.
 */
export function ModelDetailPanel({
  atomicSelected,
  onFindLoras,
  onFindDspark,
  model,
  onStrataVariantChange,
  name,
  pickIcon,
  facts,
  formatLabel = HUB_FORMAT_LABELS[facts.format],
  unserved,
  paramsLoading = false,
  cardLoading = false,
  engines,
  budgetBytes,
  liked,
  onToggleLike,
  onCollapse,
  className,
}: ModelDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const [selectedQuantId, setSelectedQuantId] = useState<string>()
  const quant =
    model.quants?.find((q) => q.model_id === selectedQuantId) ??
    listedDeviceQuant(model, budgetBytes)
  const resident = residentWeightBytes(model, quant)
  const supportsLlamaAddons =
    !atomicSelected &&
    facts.format === 'gguf' &&
    engines.includes('llamacpp-upstream')
  const hasWeightEstimates = model.quants?.some((q) => q.residentWeightBytes)
  const selectedSize =
    (atomicSelected || hasWeightEstimates) && quant
      ? modelDownloadSizeText(model, quant)
      : facts.sizeText
  const fit =
    (atomicSelected || hasWeightEstimates) && quant && budgetBytes > 0
      ? quantFit(model, quant, budgetBytes)
      : facts.fit
  const foundry = foundryLocalOf(model)
  const liteRt = liteRtLmOf(model)
  const geniex = geniexOf(model)
  const unknown = t('hub:table.unknown')
  const pending = (width: string) => (
    <PendingValue className={cn('h-4', width)} />
  )
  const engineText = engines.map(hubEngineLabel).join(', ')
  const updated = formatTimeAgo(
    model.last_modified ?? model.created_at,
    i18n.language
  )

  // An engine's card too old, in that engine's words; otherwise what the model runs on.
  const unservedNote = ({ tooOld }: UnservedCheckpoint<ManagedEngine>) =>
    tooOld
      ? t(hubKey(tooOld.engine)('blocker.compute-capability-too-low'), {
          required: tooOld.required,
          actual: tooOld.actual,
        })
      : t('hub:safetensorsEngineUnavailable')

  const items: [string, ReactNode][] = [
    [
      t('hub:table.column.parameters'),
      facts.params ?? (paramsLoading ? pending('w-12') : unknown),
    ],
    [t('hub:table.column.format'), formatLabel],
    [t('hub:table.column.engines'), engineText || unknown],
    [
      t('hub:table.column.capabilities'),
      facts.capabilities.map((cap) => cap.label).join(', ') ||
        t('hub:table.notSpecified'),
    ],
    [
      t('hub:table.column.downloadSize'),
      selectedSize ?? (cardLoading ? pending('w-14') : unknown),
    ],
    [
      t('hub:table.column.thisDevice'),
      fit ? (
        <FitBadge fit={fit} className="px-1.5 py-0.5 text-[10px]" />
      ) : model.is_managed ||
        foundry ||
        liteRt ||
        geniex ||
        model.strata ||
        model.fastflowlm ||
        model.is_fastflowlm ? (
        t('hub:table.deviceInCard')
      ) : cardLoading ? (
        pending('w-16')
      ) : (
        unknown
      ),
    ],
  ]

  return (
    <div className={cn('min-w-0', className)} data-testid="model-detail-panel">
      <header className="flex flex-wrap items-center gap-2 p-4 pb-0">
        <button
          type="button"
          aria-expanded="true"
          aria-label={t('hub:table.collapse', { name })}
          onClick={onCollapse}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <ChevronDown size={14} className="shrink-0" />
          <ModelLogo
            author={model.developer}
            name={model.model_name}
            icon={pickIcon}
            className="size-8 shrink-0 rounded-md"
          />
          <span className="flex min-w-0 flex-col">
            <span className="min-w-0 break-words text-sm font-semibold">
              {name}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 text-xs font-normal text-muted-foreground">
              <span className="min-w-0 truncate">
                {foundry
                  ? foundry.model_id
                  : liteRt
                    ? liteRt.repo || liteRt.model_id
                    : geniex
                      ? geniex.gguf?.repo || geniex.model_id
                      : model.strata
                        ? `strata/${model.strata.variant_id}`
                        : hubRepoId(model)}
              </span>
              {!!model.downloads && model.downloads > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <IconDownload size={12} />
                  {formatDownloads(model.downloads)}
                </span>
              )}
              {!!model.likes && model.likes > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <IconHeart size={12} />
                  {formatDownloads(model.likes)}
                </span>
              )}
              {updated && <span>{t('hub:updatedAgo', { ago: updated })}</span>}
            </span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(liked ? 'hub:table.unlike' : 'hub:table.like', {
            name,
          })}
          aria-pressed={liked}
          onClick={onToggleLike}
        >
          <Heart
            size={16}
            className={liked ? 'fill-rose-400 text-rose-400' : undefined}
          />
        </Button>
        {onFindDspark && supportsLlamaAddons && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 rounded-full"
            onClick={() => onFindDspark(hubRepoId(model))}
          >
            {t('hub:drafters.find')}
          </Button>
        )}
        {onFindLoras && supportsLlamaAddons && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 rounded-full"
            onClick={() => onFindLoras(hubRepoId(model))}
          >
            {t('hub:loras.find')}
          </Button>
        )}
        <SourceLink model={model} />
      </header>
      {atomicSelected && model.description && (
        <p className="px-4 pt-3 text-sm text-muted-foreground">
          {model.description}
        </p>
      )}
      <dl className="model-expanded-facts grid gap-3 p-4 text-xs">
        {items.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {quant?.lazyTensorBytes !== undefined && resident !== undefined && (
        <p className="px-4 pb-3 text-xs text-muted-foreground">
          {t('hub:residentWeightsEstimate', {
            engine: hubEngineLabel(
              atomicSelected && isAtomicEngineFile(model, quant.path)
                ? 'atomic-engine'
                : 'llamacpp-upstream'
            ),
            table: (quant.lazyTensorBytes / 1024 ** 3).toLocaleString(
              i18n.language,
              {
                maximumFractionDigits: 1,
              }
            ),
            size: (resident / 1024 ** 3).toLocaleString(i18n.language, {
              maximumFractionDigits: 1,
            }),
          })}
        </p>
      )}
      <div className="p-4 pt-0">
        {cardLoading ? (
          // The download options' own frame, so the card does not grow when they land.
          <section
            data-testid="download-options-pending"
            className="rounded-lg border border-border bg-card p-4"
          >
            <h2 className="mb-3 text-sm font-medium">
              {t('hub:downloadOptions')}
            </h2>
            <div className="flex items-center justify-between gap-3">
              {pending('w-40')}
              <Skeleton className="h-9 w-28 rounded-full" />
            </div>
          </section>
        ) : unserved ? (
          <p
            data-testid="unserved-checkpoint"
            className="text-xs text-muted-foreground"
          >
            {unservedNote(unserved)}
          </p>
        ) : (
          <DownloadOptionsSelect
            atomicAvailable={engines.includes('atomic-engine')}
            atomicSelected={atomicSelected}
            model={model}
            budgetBytes={budgetBytes}
            onStrataVariantChange={onStrataVariantChange}
            onQuantChange={
              atomicSelected || hasWeightEstimates
                ? setSelectedQuantId
                : undefined
            }
          />
        )}
      </div>
    </div>
  )
}
