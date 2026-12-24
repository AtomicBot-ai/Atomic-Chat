import { useHubSetup } from '@/containers/onboarding/SetupContext'
import { HubSetupAction } from '@/containers/onboarding/HubSetupAction'
import { AgentCatalogContext } from './AgentCatalogContext'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { IconChevronDown, IconChevronUp } from '@/components/icons/tabler'
import { MlxModelDownloadAction } from '@/containers/MlxModelDownloadAction'
import { AtomicEngineAction } from '@/containers/engines/AtomicEngineAction'
import { ModelDownloadAction } from '@/containers/ModelDownloadAction'
import { FitBadge } from '@/containers/hub/FitBadge'
import { ManagedDownloadOptions } from '@/containers/hub/ManagedDownloadOptions'
import { FoundryLocalDownloadOptions } from '@/containers/hub/FoundryLocalDownloadOptions'
import { LiteRtLmDownloadOptions } from '@/containers/hub/LiteRtLmDownloadOptions'
import { GeniexDownloadOptions } from '@/containers/hub/GeniexDownloadOptions'
import { StrataDownloadOptions } from '@/containers/hub/StrataDownloadOptions'
import { FastFlowLmDownloadOptions } from '@/containers/hub/FastFlowLmDownloadOptions'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  findInstalledLocalModel,
  LLAMACPP_PROVIDERS,
  MLX_PROVIDER,
  mlxModelIds,
  quantModelIds,
} from '@/lib/hub-installed'
import {
  estimateFit,
  parseFileSizeToBytes,
  pickDownloadQuant,
  downloadQuantLabel,
  quantFit,
} from '@/lib/model-card'
import { getMlxTotalFileSize, getTotalDownloadFileSize } from '@/lib/models'
import { cn } from '@/lib/utils'
import { isAtomicEngineFile } from '@/lib/hub-model-engines'
import type { CatalogModel } from '@/services/models/types'

export type DownloadOptionsSelectProps = {
  atomicAvailable?: boolean
  atomicSelected?: boolean
  model: CatalogModel
  onStrataVariantChange?: (id: string) => void
  onQuantChange?: (id: string | undefined) => void
  /** Memory budget in bytes; 0 hides the fit indicators. */
  budgetBytes: number
}

/**
 * Collapsed quant selector with the LM Studio shape: the chosen variant plus a
 * disclosure listing every quant with its size and the same hardware-fit badge
 * used by Welcome and the recommendation cards.
 *
 * MLX repos ship as one safetensors set rather than a list of quants, so they
 * skip the selector entirely and render the MLX download action directly; so
 * do TensorRT-LLM checkpoints, with the core's verdict in place of the fit.
 */
export function DownloadOptionsSelect({
  atomicAvailable,
  atomicSelected,
  model,
  onStrataVariantChange,
  onQuantChange,
  budgetBytes,
}: DownloadOptionsSelectProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const setup = useHubSetup()
  const agent = useContext(AgentCatalogContext)
  const quants = setup?.quants ?? agent?.quants
  const [selectedId, setSelectedId] = useState<string | null>(
    () => quants?.get(model.model_name) ?? null
  )
  const sectionRef = useRef<HTMLElement>(null)

  const returnToDownloadAction = () => {
    requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
        block: 'start',
      })
    })
  }

  const defaultQuant = useMemo(
    () => pickDownloadQuant(model, budgetBytes),
    [model, budgetBytes]
  )
  // A repo whose Q8 is on disk should open on that quant, not on the one the
  // device would download — otherwise "New chat" and the delete button hide
  // behind the disclosure.
  const providers = useModelProvider((state) => state.providers)
  const installedQuant = useMemo(
    () =>
      (model.quants ?? []).find((quant) =>
        findInstalledLocalModel(
          providers,
          quantModelIds(model, quant.model_id),
          LLAMACPP_PROVIDERS
        )
      ),
    [model, providers]
  )
  const sortedQuants = useMemo(
    () =>
      [...(model.quants ?? [])].sort((left, right) => {
        const leftSize = parseFileSizeToBytes(
          getTotalDownloadFileSize(model, left)
        )
        const rightSize = parseFileSizeToBytes(
          getTotalDownloadFileSize(model, right)
        )

        if (leftSize === undefined && rightSize === undefined) return 0
        if (leftSize === undefined) return 1
        if (rightSize === undefined) return -1
        return leftSize - rightSize
      }),
    [model]
  )
  const explicit = model.quants?.find((quant) => quant.model_id === selectedId)
  const missingSelection = selectedId && !explicit
  const selected = explicit ?? installedQuant ?? defaultQuant
  useEffect(() => {
    onQuantChange?.(selected?.model_id)
  }, [onQuantChange, selected?.model_id])

  const fitKnown = budgetBytes > 0

  // Foundry Local: its variants for this platform, each with the core's verdict.
  if (model.is_foundry_local) {
    return <FoundryLocalDownloadOptions model={model} sectionRef={sectionRef} />
  }
  // LiteRT-LM: its variants for this platform, each with the core's verdict.
  if (model.is_litert_lm) {
    return <LiteRtLmDownloadOptions model={model} sectionRef={sectionRef} />
  }
  // GenieX: a GGUF's devices with the core's verdicts, or this chip's AI Hub bundle.
  if (model.strata) {
    return (
      <StrataDownloadOptions
        descriptor={model.strata}
        variants={model.strataVariants}
        onVariantChange={onStrataVariantChange}
      />
    )
  }
  if (model.fastflowlm || model.is_fastflowlm) {
    return <FastFlowLmDownloadOptions model={model} sectionRef={sectionRef} />
  }
  if (model.is_geniex) {
    return <GeniexDownloadOptions model={model} sectionRef={sectionRef} />
  }

  // One checkpoint, judged by the core rather than by size against memory.
  if (model.is_managed) {
    return <ManagedDownloadOptions model={model} sectionRef={sectionRef} />
  }

  if (model.is_mlx) {
    const agentAction = agent?.installedAction(mlxModelIds(model), [
      MLX_PROVIDER,
    ])
    const sizeText = getMlxTotalFileSize(model)
    const fit = estimateFit(parseFileSizeToBytes(sizeText), budgetBytes)
    return (
      <section
        ref={sectionRef}
        className="scroll-mt-4 rounded-lg border border-border bg-card p-4"
      >
        <h2 className="mb-3 text-sm font-medium">{t('hub:downloadOptions')}</h2>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {fitKnown && (
              <FitBadge fit={fit} className="px-1.5 py-0.5 text-[10px]" />
            )}
            <span className="rounded-[5px] border border-slate-300 bg-slate-100 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200">
              MLX
            </span>
            {sizeText && (
              <span className="truncate text-xs text-muted-foreground">
                {sizeText}
              </span>
            )}
          </div>
          {agentAction ??
            (setup ? (
              <HubSetupAction
                key={model.model_name}
                model={model}
                size={sizeText}
                warn={fit === 'no'}
              />
            ) : (
              <MlxModelDownloadAction
                model={model}
                deletable
                warnTooLarge={fit === 'no'}
              />
            ))}
        </div>
      </section>
    )
  }

  if (!model.quants?.length || !selected) return null

  const selectedSize = getTotalDownloadFileSize(model, selected)
  const agentAction = agent?.installedAction(
    quantModelIds(model, selected.model_id),
    atomicSelected ? ['atomic-engine'] : LLAMACPP_PROVIDERS
  )
  const selectedFit = quantFit(model, selected, budgetBytes)
  const atomicFile =
    (atomicSelected || atomicAvailable) &&
    isAtomicEngineFile(model, selected.path)

  return (
    <section
      ref={sectionRef}
      className="scroll-mt-4 rounded-lg border border-border bg-card p-4"
    >
      <h2 className="mb-3 text-sm font-medium">{t('hub:downloadOptions')}</h2>

      {/* Wraps rather than squeezes: next to a wide action ("Requires PrismML"
          and a German Download at Extra Large) the picker shrank below its quant
          chip. Below its minimum the action moves under it, to the right. */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="flex min-w-[8rem] flex-1 items-center gap-2 rounded-md bg-muted/40 px-2 py-2 text-left hover:bg-muted/60"
        >
          {fitKnown && (
            <FitBadge fit={selectedFit} className="px-1.5 py-0.5 text-[10px]" />
          )}
          <span className="shrink-0 rounded-[5px] bg-secondary px-[7px] py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
            {downloadQuantLabel(selected.model_id)}
          </span>
          {selectedSize && (
            <span className="truncate text-xs text-muted-foreground">
              {selectedSize}
            </span>
          )}
          {expanded ? (
            <IconChevronUp
              size={15}
              className="ml-auto text-muted-foreground"
            />
          ) : (
            <IconChevronDown
              size={15}
              className="ml-auto text-muted-foreground"
            />
          )}
        </button>

        {/* A quant the estimate calls too large still downloads, past a
            warning: the estimate is size against memory, not a measurement.
            An installed quant never warns — its button is "New chat".
            One group, so a "Requires PrismML" badge wraps with its button. */}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-3">
          {missingSelection ? (
            <span role="alert">{t('onboarding:missingQuant')}</span>
          ) : agentAction ? (
            agentAction
          ) : setup ? (
            <HubSetupAction
              key={selected.path}
              model={model}
              variant={selected}
              size={selectedSize}
              warn={fitKnown && selectedFit === 'no'}
            />
          ) : (
            <>
              {atomicAvailable && atomicFile && (
                <AtomicEngineAction
                  key={selected.path}
                  modelIds={quantModelIds(model, selected.model_id)}
                  primary={atomicSelected}
                />
              )}
              <ModelDownloadAction
                downloadOnly={atomicSelected}
                variant={selected}
                model={model}
                asButton
                deletable
                warnTooLarge={fitKnown && selectedFit === 'no'}
              />
            </>
          )}
        </div>
      </div>

      {!setup && atomicSelected && !atomicFile && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('hub:atomicEngineDownloadOnly')}
        </p>
      )}
      {expanded && (
        <ul className="mt-3 border-t border-border pt-2">
          {sortedQuants.map((quant) => {
            const sizeText = getTotalDownloadFileSize(model, quant)
            const fit = quantFit(model, quant, budgetBytes)
            return (
              <li key={quant.model_id}>
                <button
                  type="button"
                  onClick={() => {
                    quants?.set(model.model_name, quant.model_id)
                    setSelectedId(quant.model_id)
                    setExpanded(false)
                    returnToDownloadAction()
                  }}
                  aria-current={
                    quant.model_id === selected.model_id ? 'true' : undefined
                  }
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-muted/40',
                    quant.model_id === selected.model_id && 'bg-muted/60'
                  )}
                >
                  {fitKnown && (
                    <FitBadge fit={fit} className="px-1.5 py-0.5 text-[10px]" />
                  )}
                  <span className="rounded-[5px] bg-secondary px-[7px] py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                    {downloadQuantLabel(quant.model_id)}
                  </span>
                  {sizeText && (
                    <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">
                      {sizeText}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
