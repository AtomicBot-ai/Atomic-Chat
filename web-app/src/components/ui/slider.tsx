import './atomic-controls.css'
import * as React from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useVelocity,
} from "motion/react"

import { useAppReducedMotion } from "@/hooks/useAppReducedMotion"
import { cn } from "@/lib/utils"

const THUMB_RADIUS = 7
const TICKED_THUMB_SIZE = 22
const rangeFill = "absolute bg-[#0070f3] data-[disabled]:bg-foreground/35 data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full dark:bg-[#4090ff] dark:data-[disabled]:bg-foreground/35"

// Radix keeps the thumb's center inset at the endpoints. Use the same
// coordinates for the marks and the fill beneath the visible thumb.
function thumbPosition(ratio: number, inset: number) {
  return `calc(${ratio * 100}% + ${inset * (1 - 2 * ratio)}px)`
}

function sliderTicks(min: number, max: number, step: number) {
  const range = max - min
  if (!Number.isFinite(range) || range <= 0 || !Number.isFinite(step) || step <= 0) return []

  // Limit dense scales to a handful of marks and keep each tick on a valid step.
  const ideal = range / 5
  const magnitude = 10 ** Math.floor(Math.log10(ideal))
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= ideal) ?? 10
  const interval = Math.max(1, Math.round(factor * magnitude / step)) * step
  const count = Math.ceil(range / interval - 1e-8)
  const ticks = [min]
  for (let index = 1; index < count; index++) {
    ticks.push(Number((min + index * interval).toPrecision(14)))
  }
  ticks.push(max)
  return ticks
}

function JellySliderThumb({
  progress,
  label,
  pressed,
}: {
  progress: number
  label: string
  pressed: boolean
}) {
  const reduceMotion = useAppReducedMotion()
  const position = useMotionValue(progress)
  const velocity = useVelocity(position)
  const targetStretch = useTransform(velocity, (speed) =>
    1 + Math.min(Math.abs(speed) * 0.06, 0.26)
  )
  const stretch = useSpring(targetStretch, { stiffness: 420, damping: 23, mass: 0.65 })
  const squash = useTransform(stretch, (width) => 1 - (width - 1) * 0.45)

  React.useLayoutEffect(() => {
    if (pressed && !reduceMotion) position.set(progress)
    else position.jump(progress)
  }, [position, pressed, progress, reduceMotion])

  return (
    <>
      <motion.span
        aria-hidden="true"
        data-slot="slider-thumb-face"
        className="jelly-slider-thumb-face"
        style={reduceMotion ? undefined : { scaleX: stretch, scaleY: squash }}
      />
      <AnimatePresence initial={false}>
        {pressed && (
          <motion.span
            aria-hidden="true"
            className="jelly-slider-value"
            initial={reduceMotion ? false : { opacity: 0, y: 7, scale: 0.8 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.86 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.24, bounce: 0.08 }}
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </>
  )
}

function Slider({
  className,
  "aria-label": ariaLabel,
  "aria-valuetext": ariaValueText,
  defaultValue,
  value,
  min = 0,
  max = 100,
  step = 1,
  showTicks = false,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onKeyDown,
  onValueChange,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { showTicks?: boolean }) {
  const thumbCount = (value ?? defaultValue)?.length ?? 1
  const ticks = showTicks && props.orientation !== "vertical" ? sliderTicks(min, max, step) : []
  const thumbValue = value?.[0]
  const centeredFill = ticks.length > 0 && thumbCount === 1 && thumbValue !== undefined && Number.isFinite(thumbValue)
  const progress = centeredFill ? Math.min(1, Math.max(0, (thumbValue - min) / (max - min))) : 0
  const thumbInset = centeredFill ? TICKED_THUMB_SIZE / 2 : THUMB_RADIUS
  const pointer = React.useRef<{
    id: number
    tolerance: number
  } | null>(null)
  const [pressed, setPressed] = React.useState(false)

  function clearPointer(event: React.PointerEvent) {
    if (pointer.current?.id !== event.pointerId) return
    pointer.current = null
    setPressed(false)
  }

  function handleValueChange(values: number[]) {
    const drag = pointer.current
    if (!drag || values.length !== 1) {
      onValueChange?.(values)
      return
    }

    const raw = values[0]
    let closest: number | undefined
    let distance = drag.tolerance
    for (const tick of ticks) {
      const delta = Math.abs(tick - raw)
      if (delta <= distance) {
        closest = tick
        distance = delta
      }
    }
    onValueChange?.([closest ?? raw])
  }

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      data-slider-pressed={pressed || undefined}
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      step={step}
      className={cn(
        "relative flex w-full touch-none items-center select-none data-[disabled]:opacity-55 data-[orientation=horizontal]:min-h-6 data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-44 data-[orientation=vertical]:w-6 data-[orientation=vertical]:flex-col",
        className
      )}
      {...props}
      onValueChange={handleValueChange}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (event.defaultPrevented || props.disabled || !event.isPrimary || event.button !== 0 ||
            value === undefined || thumbCount !== 1 || ticks.length === 0) return

        const width = event.currentTarget.getBoundingClientRect().width
        if (width > 0) {
          pointer.current = {
            id: event.pointerId,
            tolerance: (max - min) * Math.min(7 / width, 0.025),
          }
          setPressed(true)
        }
      }}
      onPointerUp={(event) => {
        clearPointer(event)
        onPointerUp?.(event)
      }}
      onPointerCancel={(event) => {
        clearPointer(event)
        onPointerCancel?.(event)
      }}
      onLostPointerCapture={(event) => {
        clearPointer(event)
        onLostPointerCapture?.(event)
      }}
      onKeyDown={(event) => {
        pointer.current = null
        setPressed(false)
        onKeyDown?.(event)
      }}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        data-ticked={centeredFill || undefined}
        className="relative grow overflow-hidden rounded-full bg-foreground/9 data-[orientation=horizontal]:w-full data-[orientation=horizontal]:h-2 data-[orientation=vertical]:h-full data-[orientation=vertical]:w-2 dark:bg-foreground/16"
      >
        {centeredFill ? (
          <span
            aria-hidden="true"
            data-slot="slider-range"
            data-orientation="horizontal"
            data-disabled={props.disabled ? "" : undefined}
            className={cn("rounded-full", rangeFill)}
            style={{
              [props.inverted ? "insetInlineEnd" : "insetInlineStart"]: 0,
              width: progress === 0 || progress === 1
                ? `${progress * 100}%`
                : thumbPosition(progress, thumbInset),
            }}
          />
        ) : (
          <SliderPrimitive.Range data-slot="slider-range" className={cn("rounded-full", rangeFill)} />
        )}
        {ticks.length > 0 && (
          <span
            aria-hidden="true"
            data-slot="slider-ticks"
            className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 opacity-50"
          >
            {ticks.map((tick) => {
              const ratio = (tick - min) / (max - min)
              const position = props.inverted ? 1 - ratio : ratio
              return (
                <span
                  key={tick}
                  data-slot="slider-tick"
                  data-filled={(centeredFill && !props.disabled && progress > 0 && ratio <= progress) || undefined}
                  className="absolute size-[3px] rounded-full bg-foreground/30"
                  style={{
                    insetInlineStart: thumbPosition(position, thumbInset),
                    marginInlineStart: -1.5,
                  }}
                />
              )
            })}
          </span>
        )}
      </SliderPrimitive.Track>
      {Array.from({ length: thumbCount }, (_, index) => (
        <SliderPrimitive.Thumb
          aria-valuetext={ariaValueText}
          data-slot="slider-thumb"
          key={index}
          aria-label={thumbCount === 1 ? ariaLabel : undefined}
          aria-labelledby={thumbCount === 1 ? props['aria-labelledby'] : undefined}
          aria-describedby={props['aria-describedby']}
          style={centeredFill ? { width: TICKED_THUMB_SIZE, height: TICKED_THUMB_SIZE } : undefined}
          className={cn(
            "shrink-0 cursor-grab rounded-full active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0070f3] data-[disabled]:cursor-default dark:focus-visible:outline-[#4090ff]",
            centeredFill ? "relative grid place-items-center" : "block size-3.5 bg-white shadow-[0_1px_3px_rgb(0_0_0/24%)]"
          )}
        >
          {centeredFill && (
            <JellySliderThumb
              progress={progress}
              label={ariaValueText ?? String(thumbValue)}
              pressed={pressed && !props.disabled}
            />
          )}
        </SliderPrimitive.Thumb>
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
