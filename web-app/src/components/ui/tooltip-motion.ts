import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { animateSingleValue as animate, styleEffect } from 'motion'
import { useMotionValue } from 'motion/react'

type Target = {
  x: number
  y: number
  width: number
  height: number
  state: string
}

// Physical springs inherit the MotionValue's velocity on retarget. A duration-
// based spring or a new CSS ease-out would discard that velocity every time.
const spring = {
  type: 'spring' as const,
  stiffness: 440,
  damping: 42,
  mass: 1,
  restDelta: 0.03,
  restSpeed: 0.1,
}

export function useTooltipMotion(
  ref: RefObject<HTMLDivElement | null>,
  target: Target | null
) {
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const width = useMotionValue(0)
  const height = useMotionValue(0)
  const opacity = useMotionValue(0)
  const values = useMemo(
    () => ({ x, y, width, height, opacity }),
    [x, y, width, height, opacity]
  )
  const initialized = useRef<HTMLElement | null>(null)
  const [reduced, setReduced] = useState(
    () =>
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false
  )
  const alphaTarget = useRef<number | null>(null)
  const present = target !== null
  const tx = target?.x,
    ty = target?.y,
    tw = target?.width,
    th = target?.height
  const state = target?.state

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const unbind = styleEffect(node, values)
    return () => {
      unbind()
      Object.values(values).forEach((value) => value.stop())
      initialized.current = null
      alphaTarget.current = null
    }
  }, [ref, values, present])

  useLayoutEffect(() => {
    const node = ref.current
    if (
      !node ||
      tx === undefined ||
      ty === undefined ||
      tw === undefined ||
      th === undefined
    )
      return
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const move = () => {
      // The native tuning panel disables CSS transition duration globally.
      // Read the same policy for the spring without overriding local controls.
      const disabled =
        media?.matches ||
        parseFloat(getComputedStyle(node).transitionDuration) < 0.01
      setReduced(disabled)
      const first = initialized.current !== node
      const rect = { x: tx, y: ty, width: tw, height: th }
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        if (first || disabled) values[key].jump(rect[key])
        else if (
          values[key].get() !== rect[key] ||
          Math.abs(values[key].getVelocity()) > 0.1
        )
          animate(values[key], rect[key], spring)
      }
      if (first || disabled) {
        Object.assign(node.style, {
          transform: `translate3d(${tx}px, ${ty}px, 0)`,
          width: `${tw}px`,
          height: `${th}px`,
        })
      }
      const alpha = state === 'closed' ? 0 : 1
      if (disabled || (first && state === 'instant-open')) {
        opacity.jump(alpha)
        node.style.opacity = String(alpha)
      } else if (first || alphaTarget.current !== alpha) {
        if (first) {
          opacity.jump(0)
          node.style.opacity = '0'
        }
        animate(opacity, alpha, {
          duration: alpha ? 0.16 : 0.09,
          ease: 'easeInOut',
        })
      }
      alphaTarget.current = alpha
      initialized.current = node
    }
    move()
    media?.addEventListener?.('change', move)
    window.addEventListener('atomic:layout-change', move)
    return () => {
      media?.removeEventListener?.('change', move)
      window.removeEventListener('atomic:layout-change', move)
    }
  }, [ref, values, tx, ty, tw, th, state, opacity])
  return reduced
}
