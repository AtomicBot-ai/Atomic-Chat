import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import * as SliderPrimitive from '@radix-ui/react-slider'

import {
  useGeneralSetting,
  type ReasoningBudgetLevel,
} from '@/hooks/useGeneralSetting'
import { useReasoningEffort } from '@/hooks/useReasoningEffort'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

type ReasoningEffortPanelProps = {
  className?: string
  showToggle?: boolean
}

/**
 * Sub-steps the slider keeps between two levels. The value the user picks is
 * still one of the levels, but the thumb rides a fine scale so a drag tracks
 * the pointer instead of hopping stop to stop; on release it settles onto the
 * nearest level.
 */
const SUBSTEPS = 100
const THUMB_SIZE = 24

/**
 * Settle used everywhere the control moves on its own: quick off the mark,
 * long soft landing. Matches the feel of the reference effort picker.
 */
const GLIDE = 'duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'

const clampIndex = (value: number, last: number) =>
  Math.min(Math.max(value, 0), last)

/**
 * The effort scale: an "Effort · Level" heading over a slider whose stops are
 * the levels the selected model can express. Lives inside the model pill's
 * panel, so it mounts when that panel opens and goes with it when it closes —
 * which is also what clears a drag the closing panel cut short.
 *
 * The first stop is "Off": it switches the thinking phase off, and any stop
 * past it switches it back on at that level. The optional switch restores
 * the last effort without requiring another slider adjustment.
 */
const ReasoningEffortPanel = memo(function ReasoningEffortPanel({
  className,
  showToggle = false,
}: ReasoningEffortPanelProps) {
  const { t } = useTranslation()
  const setReasoningBudget = useGeneralSetting(
    (state) => state.setReasoningBudget
  )
  const setDisableReasoning = useGeneralSetting(
    (state) => state.setDisableReasoning
  )
  const {
    enabled,
    canDisable,
    canToggle,
    setReasoningEnabled,
    shownLevel,
    preferenceDisabled,
    hasModel,
    levels: modelLevels,
    level: storedLevel,
  } = useReasoningEffort()

  // "Off" leads the scale: the fastest answer is one with no thinking phase
  // at all. A model without one has no scale to offer.
  const levels = useMemo<ReasoningBudgetLevel[]>(
    () =>
      modelLevels.length
        ? canDisable
          ? ['off', ...modelLevels]
          : modelLevels
        : [],
    [canDisable, modelLevels]
  )
  const level: ReasoningBudgetLevel | undefined = modelLevels.length
    ? enabled && storedLevel
      ? storedLevel
      : canDisable
        ? 'off'
        : modelLevels[0]
    : undefined
  const lastIndex = levels.length - 1
  const levelIndex = level ? levels.indexOf(level) : 0

  // While a pointer is down the thumb follows the fine-grained scale locally.
  // The model preference is committed from Radix's exact final value on
  // release. Keeping those two jobs separate avoids WebKit's pointer-up /
  // lost-capture ordering resetting cloud effort back to its previous level.
  const [dragging, setDragging] = useState(false)
  const [position, setPosition] = useState(levelIndex * SUBSTEPS)
  const previewIndex = dragging
    ? clampIndex(Math.round(position / SUBSTEPS), lastIndex)
    : levelIndex
  const displayLevel = levels[previewIndex] ?? level
  const levelLabel = displayLevel
    ? t(`common:reasoningEffort.${displayLevel}`)
    : undefined
  const isMax = displayLevel === 'max'
  const sliderPosition = dragging ? position : levelIndex * SUBSTEPS

  const progress = lastIndex > 0 ? sliderPosition / (lastIndex * SUBSTEPS) : 0
  // Radix moves the 24px thumb across the remaining track. End the fill at
  // its outer edge so the inset white face has 2px of colour on every side.
  const fillEnd = `calc(${progress * 100}% + ${THUMB_SIZE * (1 - progress)}px)`
  // Follow the pointer continuously across the final interval, even on models
  // whose highest supported level is named something other than Max.
  const spectrum = Math.max(0, sliderPosition / SUBSTEPS - (lastIndex - 1))

  // Radix only learns the thumb's width after its first paint, and then nudges
  // `left` by half of it. With the glide already live that correction plays as
  // a slide of up to half a thumb every time the panel opens, so it waits for
  // the layout to settle first.
  const [glide, setGlide] = useState(false)
  useEffect(() => {
    let settled = 0
    const painted = requestAnimationFrame(() => {
      settled = requestAnimationFrame(() => setGlide(true))
    })
    // A backgrounded window never paints, so the frames above never arrive;
    // the picker would then be left without its glide for good.
    const fallback = setTimeout(() => setGlide(true), 150)
    return () => {
      cancelAnimationFrame(painted)
      cancelAnimationFrame(settled)
      clearTimeout(fallback)
    }
  }, [])
  /** Motion the control makes on its own, as opposed to under the pointer. */
  const gliding = glide && !dragging

  // Off flips the switch and leaves the stored level alone, so the settings
  // that read it keep it, and a model picked later starts from it.
  const applyIndex = useCallback(
    (index: number) => {
      const next = levels[clampIndex(index, levels.length - 1)]
      if (!next) return
      if (next === 'off') {
        if (next === level) return
        setDisableReasoning(true)
        return
      }
      // A required-thinking API displays its weakest effort even while a
      // fresh profile still carries the global `disableReasoning: true`
      // default. Clear that persisted flag when the user chooses an effort;
      // otherwise the capability resolver keeps forcing the first level and
      // the slider appears to snap back until a local model has been used.
      if (preferenceDisabled) setDisableReasoning(false)
      if (next === level && !preferenceDisabled) return
      setReasoningBudget(next)
    },
    [levels, level, preferenceDisabled, setDisableReasoning, setReasoningBudget]
  )

  /** Commit the exact value Radix reports at the end of a pointer pass. */
  const commitPosition = useCallback(
    (next: number) => {
      const index = clampIndex(Math.round(next / SUBSTEPS), lastIndex)
      applyIndex(index)
      setPosition(index * SUBSTEPS)
      setDragging(false)
    },
    [applyIndex, lastIndex]
  )

  // Arrow/Home/End move a whole level: Radix would otherwise step by one
  // sub-step, which on this scale is an invisible nudge. Preventing the default
  // is what stops its own handler from running.
  const handleKeyDown = (event: React.KeyboardEvent) => {
    const target =
      event.key === 'Home' || event.key === 'PageDown'
        ? 0
        : event.key === 'End' || event.key === 'PageUp'
          ? lastIndex
          : event.key === 'ArrowRight' || event.key === 'ArrowUp'
            ? levelIndex + 1
            : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
              ? levelIndex - 1
              : undefined
    if (target === undefined) return

    event.preventDefault()
    const index = clampIndex(target, lastIndex)
    setDragging(false)
    setPosition(index * SUBSTEPS)
    applyIndex(index)
  }

  if (!hasModel) return null

  if (!level) {
    return (
      <div
        className={cn(className, 'opacity-60')}
        data-test-id="reasoning-effort-panel"
        aria-disabled="true"
      >
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">
            {t('common:reasoningEffort.title')}
          </span>
          <span className="font-medium text-muted-foreground">
            {t('common:reasoningEffort.unavailable')}
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className={className} data-test-id="reasoning-effort-panel">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">
          {t('common:reasoningEffort.title')}
        </span>
        {/* Every level is rendered on one stacked cell so the heading
            neither jumps in width nor swaps text mid-drag: the outgoing
            name lifts away while the incoming one rises into place. */}
        <span className="grid">
          {levels.map((option, index) => (
            <span
              key={option}
              aria-hidden={option !== displayLevel}
              className={cn(
                'col-start-1 row-start-1 font-medium transition-[opacity,translate,color] duration-150 ease-out motion-reduce:transition-none',
                option === displayLevel
                  ? 'translate-y-0 opacity-100'
                  : index < previewIndex
                    ? '-translate-y-1 opacity-0'
                    : 'translate-y-1 opacity-0',
                option === 'max' && 'text-blue-500'
              )}
            >
              {t(`common:reasoningEffort.${option}`)}
            </span>
          ))}
        </span>
        {showToggle && canToggle && (
          <Switch
            className="ms-auto focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('common:reasoning')}
            title={t('common:reasoning')}
            checked={Boolean(shownLevel)}
            onCheckedChange={setReasoningEnabled}
          />
        )}
      </div>
      {levels.length > 1 && (
        <>
          <div className="text-muted-foreground mt-2 flex items-center justify-between text-[11px]">
            <span>{t('common:reasoningEffort.faster')}</span>
            <span>{t('common:reasoningEffort.smarter')}</span>
          </div>
          <SliderPrimitive.Root
            className={cn(
              'relative mt-1 flex h-6 w-full touch-none items-center select-none',
              // Radix positions the thumb wrapper — the root's last child
              // — with `left`, so the glide has to be animated there and
              // not on the thumb we style. Under the pointer it is off, so
              // the thumb sits exactly where the finger is.
              // Class names have to be spelled out for Tailwind's
              // scanner, so this repeats GLIDE rather than composing it.
              gliding &&
                '[&>span:last-child]:transition-[left] [&>span:last-child]:duration-300 [&>span:last-child]:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:[&>span:last-child]:transition-none'
            )}
            min={0}
            max={lastIndex * SUBSTEPS}
            step={1}
            value={[sliderPosition]}
            onKeyDown={handleKeyDown}
            onValueChange={([next]) => {
              setDragging(true)
              setPosition(next)
            }}
            onValueCommit={([next]) => commitPosition(next)}
          >
            <SliderPrimitive.Track className="reasoning-effort-track bg-muted relative h-6 w-full grow rounded-full">
              <span
                aria-hidden
                data-effort-fill
                className={cn(
                  'reasoning-effort-fill pointer-events-none absolute inset-y-0 start-0 rounded-full bg-blue-500',
                  gliding && `transition-[inline-size] ${GLIDE} motion-reduce:transition-none`
                )}
                style={{ inlineSize: fillEnd }}
              >
                <span
                  data-effort-spectrum
                  className={cn(
                    'absolute inset-0 rounded-full',
                    gliding && `transition-opacity ${GLIDE} motion-reduce:transition-none`
                  )}
                  style={{ backgroundImage: 'var(--effort-spectrum)', opacity: spectrum }}
                />
              </span>
              {/* Stops line up with where the thumb can actually sit:
                  inset by half the thumb (12px) minus half a dot (2px). */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-[10px]">
                {levels.map((option, index) => (
                  <span
                    key={option}
                    className={cn(
                      'size-1 rounded-full transition-colors duration-300 ease-out motion-reduce:transition-none',
                      index === lastIndex && !isMax
                        ? 'bg-blue-500'
                        : 'bg-muted-foreground/30'
                    )}
                  />
                ))}
              </div>
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
              data-slot="slider-thumb"
              aria-label={t('common:reasoningEffort.title')}
              aria-valuemin={0}
              aria-valuenow={previewIndex}
              aria-valuemax={lastIndex}
              aria-valuetext={levelLabel}
              className="relative block cursor-grab rounded-full ring-ring/50 outline-hidden before:absolute before:inset-0.5 before:rounded-full before:bg-white before:shadow-[0_1px_3px_rgb(0_0_0/24%)] active:cursor-grabbing focus-visible:ring-4"
              style={{ inlineSize: THUMB_SIZE, blockSize: THUMB_SIZE }}
            />
          </SliderPrimitive.Root>
        </>
      )}
    </div>
  )
})

export default ReasoningEffortPanel
