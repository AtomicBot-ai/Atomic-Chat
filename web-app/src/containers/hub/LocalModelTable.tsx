import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { useHubTableWindow } from './useHubTableWindow'
import { ArrowUpDown, ChevronRight, Heart } from '@/components/icons/lucide'
import { ModelLogo } from '@/containers/ModelLogo'
import { FitBadge } from '@/containers/hub/FitBadge'
import { ModelDetailPanel } from '@/containers/hub/ModelDetailPanel'
import { StrataQuantSelect } from '@/containers/hub/StrataDownloadOptions'
import { useModelProvider } from '@/hooks/useModelProvider'
import { PendingValue } from '@/containers/hub/PendingValue'
import { isHuggingFaceCardFailed } from '@/hooks/useHuggingFaceFeed'
import { useModelLikes } from '@/hooks/useModelLikes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  HUB_FORMAT_LABELS,
  modelDownloadSizeText,
  SAFETENSORS_FORMAT_LABEL,
} from '@/lib/hub-filters'
import { hubEngineLabel, type HubEngineId } from '@/lib/hub-model-engines'
import {
  hubModelFacts,
  hubModelSummary,
  hubSupportsTools,
  hubModelName,
  hubRepoId,
  hubSortValue,
  type HubModelFacts,
  type HubSortableColumn,
} from '@/lib/hub-model-facts'
import { foundryLocalOf } from '@/lib/foundry-local/hub'
import { liteRtLmOf } from '@/lib/litert-lm/hub'
import { geniexOf } from '@/lib/geniex/hub'
import type { UnservedCheckpoint } from '@/lib/managed-engine/hub-state'
import type { ManagedEngine } from '@/lib/managed-engines'
import type { ModelFormat } from '@/lib/model-card'
import { cn } from '@/lib/utils'
import type { CatalogModel } from '@/services/models/types'
import { splashFormatLabel } from '@/services/splash/catalog'
import type { StaffPick } from '@/services/staff-picks-registry'
import { useHubModelParams } from '@/stores/hub-model-params-store'
import './hub.css'

/** A row of the table, plus the provenance it needs to render. */
export type LocalModelTableItem = {
  model: CatalogModel
  pick?: StaffPick
  fromHuggingFace?: boolean
  strataDiskBlocked?: boolean
  /**
   * The section the row belongs to (Recommended, More from Hugging Face, a curated list…). A
   * heading row is drawn wherever the section changes.
   */
  section?: string
  /** The format the row reads as instead of the list's: a linked managed checkpoint's engine. */
  format?: ModelFormat
  /**
   * A linked safetensors checkpoint where no managed engine is offered: it reads as safetensors,
   * and its card says what it runs on in place of download options.
   */
  unserved?: UnservedCheckpoint<ManagedEngine>
}

/** How many rows before the end of the list the next page is asked for. */
const PREFETCH_ROWS = 8

type Column = {
  key: string
  label: string
  sort?: HubSortableColumn
}

const COLUMNS = [
  { key: 'model', sort: 'model' },
  { key: 'parameters', sort: 'parameters' },
  { key: 'format', sort: 'format' },
  { key: 'capabilities' },
  { key: 'downloadSize', sort: 'downloadSize' },
  { key: 'thisDevice' },
  { key: 'engines', sort: 'engines' },
] as const satisfies readonly { key: string; sort?: HubSortableColumn }[]

export type LocalModelTableProps = {
  onFindLoras?: (source: string) => void
  onFindDspark?: (source: string) => void
  items: readonly LocalModelTableItem[]
  /** The open row's model id, or `null` when every row is closed. */
  selected: string | null
  /** Bring a card opened via a repository link into the viewport once it mounts. */
  revealSelected?: boolean
  /** Open a row, or close the open one (`null`). */
  onSelect: (modelId: string | null) => void
  /** Memory budget in bytes; 0 leaves the fit unknown. */
  budgetBytes: number
  /** The format the Hub lists: a managed checkpoint reads as it. */
  format?: ModelFormat
  /** The engines this machine offers; a row names only these. */
  atomicSelected?: boolean
  splashSelected?: boolean
  availableEngines: ReadonlySet<HubEngineId>
  /** The model ids of the rows on screen, in list order, whenever they change. */
  onVisibleRowsChange?: (modelIds: string[]) => void
  /** Virtualize against the Hub's existing scroll region, without a nested scrollbar. */
  scrollElementRef?: RefObject<HTMLDivElement | null>
  initialScrollOffset?: number
  /**
   * Whether the end of the list (its last few rows) is on screen. Reported `false` the moment
   * the rows change, before anything is measured, so a parent never pages on a stale reading.
   */
  onEndVisibleChange?: (visible: boolean) => void
}

type Row = LocalModelTableItem & {
  name: string
  facts: HubModelFacts
  /** The Format cell: the facts' format, or safetensors for an unserved checkpoint. */
  formatLabel: string
  engines: HubEngineId[]
  /** Hugging Face has not answered the parameter count for a name that carries none. */
  paramsLoading: boolean
  /** The Hugging Face card with the row's sizes and download options is on its way. */
  cardLoading: boolean
}

/** Where Hugging Face's parameter count is asked for: a name that carries none. */
const needsHubParams = (model: CatalogModel, facts: HubModelFacts) =>
  !facts.params &&
  !model.splashLibrary &&
  !model.strata &&
  !model.is_managed &&
  !foundryLocalOf(model) &&
  !liteRtLmOf(model) &&
  !geniexOf(model)

/**
 * Whose repository a row is, when the row is named after the repository: four uploads of one
 * model (bartowski's, unsloth's…) otherwise read alike until opened. A pick's title and a
 * Foundry Local or LiteRT-LM model's name are names of their own and need none.
 */
const repoOwner = (
  model: CatalogModel,
  pick: StaffPick | undefined
): string | undefined => {
  if (
    model.strata ||
    pick?.title ||
    foundryLocalOf(model) ||
    liteRtLmOf(model) ||
    geniexOf(model)
  )
    return undefined
  const repo = hubRepoId(model)
  const slash = repo.indexOf('/')
  return slash > 0 ? repo.slice(0, slash) : undefined
}

/**
 * A feed row lists only the repo; its sizes, fit and download options arrive with its card,
 * fetched once the row is on screen or open, unless that fetch failed.
 */
const awaitsCard = (item: LocalModelTableItem) =>
  !!item.fromHuggingFace &&
  !item.unserved &&
  !item.model.is_managed &&
  !foundryLocalOf(item.model) &&
  !liteRtLmOf(item.model) &&
  !geniexOf(item.model) &&
  modelDownloadSizeText(item.model) === undefined &&
  !isHuggingFaceCardFailed(item.model.model_name)

/**
 * The Hub's local models: one row per model with what the listing says about it, sortable by
 * column (unknown values last either way), and one row open at a time with its facts and
 * download options in place of its summary.
 *
 * IntersectionObserver distinguishes visible models from overscan and the open card.
 * Only visible models request metadata or trigger the next page.
 */
export function LocalModelTable({
  onFindLoras,
  onFindDspark,
  items,
  selected,
  revealSelected,
  onSelect,
  budgetBytes,
  format,
  atomicSelected,
  splashSelected,
  availableEngines,
  onVisibleRowsChange,
  onEndVisibleChange,
  scrollElementRef,
  initialScrollOffset = 0,
}: LocalModelTableProps) {
  const { t } = useTranslation()
  const liked = useModelLikes((state) => state.liked)
  const toggleLike = useModelLikes((state) => state.toggle)
  const [technical, setTechnical] = useState(false)
  const [sort, setSort] = useState<{
    column: HubSortableColumn
    direction: 1 | -1
  } | null>(null)
  const [selectedQuants, setSelectedQuants] = useState<Record<string, string>>(
    {}
  )
  const installedStrata = useModelProvider(
    (state) =>
      state.providers.find((provider) => provider.provider === 'strata')?.models
  )
  const selectQuant = useCallback((modelId: string, variantId: string) => {
    setSelectedQuants((current) => ({ ...current, [modelId]: variantId }))
  }, [])
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const onVisibleRowsChangeRef = useRef(onVisibleRowsChange)
  const onEndVisibleChangeRef = useRef(onEndVisibleChange)
  onVisibleRowsChangeRef.current = onVisibleRowsChange
  onEndVisibleChangeRef.current = onEndVisibleChange
  const hubParams = useHubModelParams((state) => state.params)
  // Row id → the repo whose parameter count is asked for once the row is on screen.
  const paramsToAskRef = useRef(new Map<string, string>())

  const columns: Column[] = COLUMNS.map((column) => ({
    ...column,
    label: t(`hub:table.column.${column.key}`),
  }))

  const rows = useMemo<Row[]>(() => {
    const ask = new Map<string, string>()
    const built = items.map((item) => {
      const variants = item.model.strataVariants
      const selectedVariant =
        variants?.find(
          (variant) =>
            variant.variant_id === selectedQuants[item.model.model_name]
        ) ??
        variants?.find((variant) =>
          installedStrata?.some((model) => model.id === variant.variant_id)
        )
      const model = selectedVariant
        ? { ...item.model, strata: selectedVariant }
        : item.model
      const listed = hubModelFacts(model, {
        format: item.format ?? format,
        budgetBytes: splashSelected ? 0 : budgetBytes,
        categories: atomicSelected ? [] : item.pick?.categories,
      })
      const repo = hubRepoId(item.model)
      const needsParams = needsHubParams(item.model, listed)
      if (needsParams && !(repo in hubParams)) {
        ask.set(item.model.model_name, repo)
      }
      const facts = needsParams
        ? { ...listed, params: hubParams[repo] ?? undefined }
        : listed
      const engines = facts.engines.filter((id) => availableEngines.has(id))
      if (atomicSelected && engines.includes('atomic-engine')) {
        engines.splice(engines.indexOf('atomic-engine'), 1)
        engines.unshift('atomic-engine')
      }
      const formatLabel = splashSelected ? splashFormatLabel(model) : undefined
      return {
        ...item,
        model,
        name: hubModelName(model, item.pick),
        facts,
        formatLabel:
          formatLabel ??
          (item.unserved
            ? SAFETENSORS_FORMAT_LABEL
            : HUB_FORMAT_LABELS[facts.format]),
        engines,
        // Until Hugging Face answers, rather than a "—" that turns into a number.
        paramsLoading: needsParams && !(repo in hubParams),
        cardLoading: awaitsCard(item),
      }
    })
    paramsToAskRef.current = ask
    if (!sort) return built
    const value = (row: Row) =>
      hubSortValue(row.name, row.facts, sort.column, hubEngineLabel)
    // A sorted list is one list: its sections would only interleave.
    return [...built]
      .sort((left, right) => {
        const a = value(left)
        const b = value(right)
        if (a === undefined) return b === undefined ? 0 : 1
        if (b === undefined) return -1
        const order =
          typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a).localeCompare(String(b))
        return order * sort.direction
      })
      .map((row) => ({ ...row, section: undefined }))
  }, [
    items,
    format,
    budgetBytes,
    availableEngines,
    sort,
    hubParams,
    selectedQuants,
    installedStrata,
    atomicSelected,
    splashSelected,
  ])

  const entries = useMemo(
    () =>
      rows.flatMap((row, index) => {
        const section =
          row.section &&
          (index === 0 || rows[index - 1].section !== row.section)
        const model = { row, heading: false, key: row.model.model_name, index }
        return section
          ? [
              {
                row,
                heading: true,
                index,
                key: `section:${index}:${row.section}`,
              },
              model,
            ]
          : [model]
      }),
    [rows]
  )
  const { windowRows, measureRef } = useHubTableWindow({
    entries,
    bodyRef,
    scrollElementRef,
    initialScrollOffset,
    selected,
    revealSelected,
  })
  const rowIds = windowRows
    .flatMap((item) =>
      typeof item === 'number' && !entries[item].heading
        ? [entries[item].key]
        : []
    )
    .join('\n')
  const nearEndKey = rows
    .slice(-PREFETCH_ROWS)
    .map((row) => row.model.model_name)
    .join('\n')
  const nearEndIds = useMemo(
    () => new Set(nearEndKey.split('\n')),
    [nearEndKey]
  )
  useEffect(() => {
    // Whatever was measured belongs to the rows before this change.
    onEndVisibleChangeRef.current?.(false)
    const body = bodyRef.current
    if (!body || typeof IntersectionObserver === 'undefined') return
    const elements = Array.from(
      body.querySelectorAll<HTMLElement>('[data-model-row]')
    )
    if (elements.length === 0) return
    const visible = new Set<HTMLElement>()
    let frame = 0
    const flush = () => {
      frame = 0
      const onScreen = elements
        .filter((element) => visible.has(element))
        .map((element) => element.dataset.modelRow ?? '')
      onVisibleRowsChangeRef.current?.(onScreen)
      const ask = paramsToAskRef.current
      useHubModelParams
        .getState()
        .ensure(onScreen.flatMap((id) => ask.get(id) ?? []))
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const element = entry.target as HTMLElement
        if (entry.isIntersecting) visible.add(element)
        else visible.delete(element)
      }
      onEndVisibleChangeRef.current?.(
        Array.from(visible).some((element) =>
          nearEndIds.has(element.dataset.modelRow ?? '')
        )
      )
      if (!frame) frame = requestAnimationFrame(flush)
    })
    for (const element of elements) observer.observe(element)
    return () => {
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [rowIds, selected, nearEndIds])

  return (
    <div className="local-models-responsive w-full min-w-0">
      <div className="mb-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{t('hub:table.count', { count: items.length })}</span>
        <button
          type="button"
          className="ml-auto cursor-pointer rounded-full px-2 py-1 hover:bg-muted hover:text-foreground"
          aria-pressed={technical}
          onClick={() => setTechnical(!technical)}
        >
          {t(technical ? 'hub:hideTechnical' : 'hub:showTechnical')}
        </button>
        {sort && (
          <button
            type="button"
            className="cursor-pointer hover:text-foreground"
            onClick={() => setSort(null)}
          >
            {t('hub:table.resetSort')}
          </button>
        )}
      </div>
      <div className="local-model-table-frame">
        <table
          data-technical={technical}
          className="local-model-table w-full text-left text-xs"
          aria-label={t('hub:table.label')}
          aria-rowcount={entries.length + 1}
        >
          <thead className="text-muted-foreground">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  data-column={column.key}
                  aria-sort={
                    sort && sort.column === column.sort
                      ? sort.direction === 1
                        ? 'ascending'
                        : 'descending'
                      : undefined
                  }
                  className="px-2 py-3 font-medium"
                >
                  {column.sort ? (
                    <button
                      type="button"
                      aria-label={t('hub:table.sortBy', {
                        column: column.label,
                      })}
                      onClick={() => {
                        const key = column.sort as HubSortableColumn
                        setSort((current) => ({
                          column: key,
                          direction:
                            current?.column === key
                              ? current.direction === 1
                                ? -1
                                : 1
                              : 1,
                        }))
                      }}
                      className="max-w-full cursor-pointer text-left hover:text-foreground"
                    >
                      <SortLabel
                        label={column.label}
                        active={sort?.column === column.sort}
                      />
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {windowRows.map((item) => {
              if (typeof item !== 'number') {
                return (
                  <tr
                    key={item.key}
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: item.height }}
                  />
                )
              }
              const { row, heading, key, index } = entries[item]
              const id = row.model.model_name
              if (heading)
                return (
                  <tr
                    key={key}
                    ref={measureRef}
                    data-index={item}
                    aria-rowindex={item + 2}
                    className="local-model-group"
                  >
                    <th
                      colSpan={COLUMNS.length}
                      scope="colgroup"
                      className="px-3 pb-2 pt-4"
                    >
                      <h2 className="text-base font-semibold text-foreground">
                        {row.section}
                      </h2>
                    </th>
                  </tr>
                )
              const isLiked = liked.includes(id)
              return selected === id ? (
                <tr
                  key={key}
                  ref={measureRef}
                  data-index={item}
                  aria-rowindex={item + 2}
                  data-model-row={id}
                  className="local-model-expanded"
                >
                  <td colSpan={COLUMNS.length} className="bg-background/65">
                    <ModelDetailPanel
                      atomicSelected={atomicSelected}
                      splashSelected={splashSelected}
                      onFindLoras={onFindLoras}
                      onFindDspark={onFindDspark}
                      onStrataVariantChange={
                        row.model.strataVariants
                          ? (variant) => selectQuant(id, variant)
                          : undefined
                      }
                      model={row.model}
                      name={row.name}
                      pickIcon={row.pick?.icon}
                      facts={row.facts}
                      formatLabel={row.formatLabel}
                      unserved={row.unserved}
                      paramsLoading={row.paramsLoading}
                      cardLoading={row.cardLoading}
                      engines={row.engines}
                      budgetBytes={budgetBytes}
                      liked={isLiked}
                      onToggleLike={() => toggleLike(id)}
                      onCollapse={() => onSelect(null)}
                    />
                  </td>
                </tr>
              ) : (
                <SummaryRow
                  key={key}
                  row={row}
                  liked={isLiked}
                  onToggleLike={toggleLike}
                  onExpand={onSelect}
                  onQuantChange={format === 'strata' ? selectQuant : undefined}
                  measureRef={measureRef}
                  striped={index % 2 === 1}
                  virtualIndex={item}
                />
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t('hub:table.footnote')}
      </p>
    </div>
  )
}

/**
 * A sortable column's heading. The arrow stays with the last word, so a narrow column wraps
 * between words rather than leaving the arrow alone on a line.
 */
function SortLabel({ label, active }: { label: string; active: boolean }) {
  const words = label.split(' ')
  const last = words.pop()
  return (
    <>
      {words.length > 0 && `${words.join(' ')} `}
      <span className="whitespace-nowrap">
        {last}
        <ArrowUpDown
          size={11}
          className={cn(
            'ml-1 inline-block align-[-1px]',
            active ? 'text-foreground' : 'opacity-40'
          )}
        />
      </span>
    </>
  )
}

type SummaryRowProps = {
  measureRef?: (node: HTMLTableRowElement | null) => void
  striped: boolean
  virtualIndex: number
  row: Row
  liked: boolean
  onToggleLike: (id: string) => void
  onQuantChange?: (modelId: string, variantId: string) => void
  onExpand: (id: string) => void
}

const SummaryRow = memo(function SummaryRow({
  row,
  liked,
  onToggleLike,
  onExpand,
  onQuantChange,
  measureRef,
  striped,
  virtualIndex,
}: SummaryRowProps) {
  const { t } = useTranslation()
  const {
    model,
    pick,
    fromHuggingFace,
    name,
    facts,
    formatLabel,
    engines,
    paramsLoading,
    cardLoading,
    strataDiskBlocked,
  } = row
  const id = model.model_name
  const foundry = foundryLocalOf(model)
  const liteRt = liteRtLmOf(model)
  const geniex = geniexOf(model)
  const unknown = t('hub:table.unknown')
  const engineText = engines.map(hubEngineLabel).join(', ')
  const verdictInCard =
    !!model.strata || model.is_managed || !!foundry || !!liteRt || !!geniex
  const owner = repoOwner(model, pick)
  const tools = hubSupportsTools({ model, pick })
  const purpose = hubModelSummary(model, pick) || (pick?.description_key && t(pick.description_key)) ||
    t(pick?.categories?.includes('coding') ? 'hub:codePurpose'
      : pick?.categories?.includes('vision') ? 'hub:visionPurpose'
      : tools ? 'hub:toolsPurpose' : 'hub:recEverydayUse')

  return (
    <tr
      ref={measureRef}
      data-striped={striped || undefined}
      data-index={virtualIndex}
      aria-rowindex={virtualIndex + 2}
      data-model-row={id}
      data-source={fromHuggingFace ? 'huggingface' : 'recommended'}
      className="local-model-summary"
    >
      <td className="p-2">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={false}
            aria-label={t('hub:table.expand', {
              name: owner ? hubRepoId(model) : name,
            })}
            onClick={() => onExpand(id)}
            className="local-model-toggle flex w-full min-w-0 cursor-pointer items-center gap-2 py-2 text-left"
          >
            <ChevronRight size={13} />
            <ModelLogo
              author={model.developer}
              name={model.model_name}
              icon={pick?.icon}
              fallback={fromHuggingFace ? 'huggingface' : 'letter'}
              className="model-row-logo size-7 shrink-0 rounded-md"
            />
            <span className="min-w-0 flex-1 font-medium">
              <span className="model-row-name">{name}</span>
              {fromHuggingFace && (
                <img
                  src="/images/model-provider/huggingface.svg"
                  alt={t('hub:fromHuggingFace')}
                  title={t('hub:fromHuggingFace')}
                  className="ml-1 inline-block size-3.5"
                />
              )}
              {owner && (
                <span
                  className="model-row-owner mt-0.5 block truncate text-[10px] font-normal text-muted-foreground"
                  title={owner}
                >
                  {owner}
                </span>
              )}
              {foundry?.origin === 'microsoft' && (
                <span className="mt-1 block text-[10px] font-normal text-muted-foreground">
                  {t('hub:foundryLocal.microsoftCatalog')}
                </span>
              )}
              {liteRt?.origin === 'huggingface' && (
                <span className="mt-1 block text-[10px] font-normal text-muted-foreground">
                  {t('hub:liteRtLm.notVerified')}
                </span>
              )}
              {geniex?.origin === 'huggingface' && (
                <span className="mt-1 block text-[10px] font-normal text-muted-foreground">
                  {t('hub:geniex.notVerified')}
                </span>
              )}
              <span className="model-purpose mt-1 block truncate text-xs font-normal text-muted-foreground" title={purpose}>
                {purpose}
              </span>
              {tools && (
                <span className="model-purpose mt-0.5 block text-[11px] font-normal text-muted-foreground">
                  {t('hub:supportsTools')}
                </span>
              )}
              <span className="model-inline-meta mt-1 text-[10px] font-normal text-muted-foreground">
                {paramsLoading && !facts.params ? (
                  <PendingValue className="h-2.5 w-6" />
                ) : (
                  (facts.params ?? '—')
                )}{' '}
                · {formatLabel}
              </span>
              <span className="model-inline-engines mt-1 text-[10px] font-normal text-muted-foreground">
                {engineText || unknown}
              </span>
            </span>
          </button>
          {onQuantChange && model.strata && model.strataVariants && (
            <StrataQuantSelect
              variants={model.strataVariants}
              selectedId={model.strata.variant_id}
              onChange={(variant) => onQuantChange(id, variant)}
              className="model-quant-details mb-1 max-w-64"
            />
          )}
        </div>
        <button
          type="button"
          className="model-options shrink-0 rounded-full bg-muted px-3 py-1.5 font-medium hover:bg-foreground/10"
          aria-expanded={false}
          aria-label={t('hub:optionsFor', { name })}
          onClick={() => onExpand(id)}
        >
          {t('hub:options')}
        </button>
        <button
          type="button"
          aria-label={t(liked ? 'hub:table.unlike' : 'hub:table.like', {
            name,
          })}
          aria-pressed={liked}
          onClick={() => onToggleLike(id)}
          className="model-like cursor-pointer rounded-full p-1.5 text-muted-foreground hover:text-rose-400"
        >
          <Heart
            size={14}
            className={liked ? 'fill-rose-400 text-rose-400' : undefined}
          />
        </button>
      </td>
      <td className="px-2 tabular-nums">
        {facts.params ?? (paramsLoading ? <PendingValue /> : '—')}
      </td>
      <td className="px-2">{formatLabel}</td>
      <td className="px-2">
        <div className="flex min-w-0 flex-wrap gap-1">
          {facts.capabilities.map((capability) => (
            <span
              key={capability.label}
              className="rounded-md bg-foreground/[.055] px-1.5 py-0.5 text-[10px]"
            >
              {capability.label}
            </span>
          ))}
        </div>
      </td>
      <td className="px-2 tabular-nums" title={t('hub:table.sizeHint')}>
        {facts.sizeText ?? (cardLoading ? <PendingValue /> : unknown)}
      </td>
      <td
        className={cn('px-2', !facts.fit && 'text-muted-foreground')}
        title={
          verdictInCard && !strataDiskBlocked
            ? t('hub:table.deviceInCardHint')
            : undefined
        }
      >
        {strataDiskBlocked ? (
          <span className="font-medium text-destructive">
            {t('hub:strata.insufficientDisk')}
          </span>
        ) : facts.fit ? (
          <FitBadge
            fit={facts.fit}
            className="model-row-fit px-2 py-0.5 text-[11px]"
          />
        ) : verdictInCard ? (
          t('hub:table.deviceInCard')
        ) : cardLoading ? (
          <PendingValue className="h-4 w-14" />
        ) : (
          unknown
        )}
      </td>
      <td className="px-2 text-[11px]" title={engineText || undefined}>
        <span>{engines[0] ? hubEngineLabel(engines[0]) : unknown}</span>
        {engines.length > 1 && (
          <span className="ml-1 text-muted-foreground" aria-label={engineText}>
            +{engines.length - 1}
          </span>
        )}
      </td>
    </tr>
  )
}, sameSummary)

/**
 * Rows are rebuilt whenever the list changes (a size arriving for one row
 * rebuilds them all); a summary repaints only when what it shows did.
 */
function sameSummary(
  previous: SummaryRowProps,
  next: SummaryRowProps
): boolean {
  const a = previous.row
  const b = next.row
  return (
    a.model === b.model &&
    a.pick === b.pick &&
    a.fromHuggingFace === b.fromHuggingFace &&
    a.strataDiskBlocked === b.strataDiskBlocked &&
    a.formatLabel === b.formatLabel &&
    a.facts.params === b.facts.params &&
    a.facts.fit === b.facts.fit &&
    a.paramsLoading === b.paramsLoading &&
    a.cardLoading === b.cardLoading &&
    a.engines.join() === b.engines.join() &&
    previous.striped === next.striped &&
    previous.virtualIndex === next.virtualIndex &&
    previous.measureRef === next.measureRef &&
    previous.onQuantChange === next.onQuantChange &&
    previous.liked === next.liked &&
    previous.onToggleLike === next.onToggleLike &&
    previous.onExpand === next.onExpand
  )
}
