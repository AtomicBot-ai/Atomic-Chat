import { memo, useEffect, useState } from 'react'

import * as Slider from '@radix-ui/react-slider'
import { cn } from '@/lib/utils'
import { ImageFieldHint } from './ImageField'

type ImageParamSliderProps = {
  id: string
  label: string
  /** What the knob does, behind an (i) beside the label. */
  description?: string
  value: number
  min: number
  max: number
  step: number
  disabled?: boolean
  onChange: (value: number) => void
}

const clamp = (value: number, lo: number, hi: number) =>
  Math.min(Math.max(value, lo), hi)

// Radix keeps the thumb's center inset at the endpoints. Use the same
// coordinates for the marks and the fill beneath the visible thumb.
function thumbPosition(ratio: number) {
  const inset = 11
  return `calc(${ratio * 100}% + ${inset * (1 - 2 * ratio)}px)`
}

function sliderTicks(min: number, max: number, step: number) {
  const range = max - min
  if (
    !Number.isFinite(range) ||
    range <= 0 ||
    !Number.isFinite(step) ||
    step <= 0
  )
    return []

  // Limit dense scales to a handful of marks and keep each tick on a valid step.
  const ideal = range / 5
  const magnitude = 10 ** Math.floor(Math.log10(ideal))
  const factor =
    [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= ideal) ?? 10
  const interval = Math.max(1, Math.round((factor * magnitude) / step)) * step
  const count = Math.ceil(range / interval - 1e-8)
  const ticks = [min]
  for (let index = 1; index < count; index++) {
    ticks.push(Number((min + index * interval).toPrecision(14)))
  }
  ticks.push(max)
  return ticks
}

/**
 * One row: label, track, value — the shape every slider on the page has, so
 * the column reads as a table of settings rather than a stack of cards.
 *
 * The value is an input, not a readout: it keeps its own text while focused
 * so the user can clear it and type a new number without the field snapping
 * back to the minimum after the first keystroke; the value is committed on
 * blur and Enter.
 */
export const ImageParamSlider = memo(function ImageParamSlider({
  id,
  label,
  description,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
}: ImageParamSliderProps) {
  const [text, setText] = useState(String(value))

  useEffect(() => {
    setText(String(value))
  }, [value])

  const current = clamp(value, min, max)
  const progress = max > min ? (current - min) / (max - min) : 0
  const commit = () => {
    const parsed = Number(text)
    if (!Number.isFinite(parsed)) {
      setText(String(value))
      return
    }
    const snapped = Math.round(parsed / step) * step
    const next = clamp(Number(snapped.toFixed(4)), min, max)
    setText(String(next))
    if (next !== value) onChange(next)
  }

  return (
    <div className="flex items-center gap-3">
      <div className="flex w-32 shrink-0 items-center gap-1">
        <label
          htmlFor={id}
          className="truncate text-xs font-medium text-foreground"
        >
          {label}
        </label>
        {description && <ImageFieldHint>{description}</ImageFieldHint>}
      </div>
      <Slider.Root
        disabled={disabled}
        value={[current]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => onChange(next)}
        className="relative flex h-6 min-w-0 flex-1 touch-none items-center select-none data-[disabled]:opacity-55"
      >
        <Slider.Track className="relative h-2 grow overflow-hidden rounded-full bg-foreground/10 dark:bg-foreground/15">
          <span
            aria-hidden
            className="absolute inset-y-0 start-0 rounded-full bg-[#0078ed] dark:bg-[#268ff5]"
            style={{
              width:
                progress === 0 || progress === 1
                  ? `${progress * 100}%`
                  : thumbPosition(progress),
            }}
          />
          {sliderTicks(min, max, step).map((tick) => (
            <span
              key={tick}
              aria-hidden
              className={cn(
                'pointer-events-none absolute top-1/2 -ms-[1.5px] size-[3px] -translate-y-1/2 rounded-full',
                tick <= current ? 'bg-white/35' : 'bg-foreground/20'
              )}
              style={{
                insetInlineStart: thumbPosition((tick - min) / (max - min)),
              }}
            />
          ))}
        </Slider.Track>
        <Slider.Thumb
          aria-label={label}
          className="grid size-[22px] cursor-grab place-items-center rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing data-[disabled]:cursor-default"
        >
          <span className="size-4 rounded-full bg-white shadow-sm transition-transform hover:scale-105 active:scale-115 motion-reduce:transition-none" />
        </Slider.Thumb>
      </Slider.Root>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          }
        }}
        className={cn(
          'h-7 w-14 shrink-0 rounded-md border border-transparent bg-transparent px-1.5 text-right text-sm tabular-nums outline-none transition-colors',
          'hover:border-input focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
          'disabled:cursor-not-allowed disabled:opacity-50',
          '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'
        )}
      />
    </div>
  )
})

export default ImageParamSlider
