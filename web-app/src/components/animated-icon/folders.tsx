import { useId } from 'react'
import { motion } from 'motion/react'
import { ICON_STROKE_WIDTH, ICON_VIEW_BOX } from '@/components/icons/iconoir'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useMediaQuery } from '@/hooks/useMediaQuery'

const BACK =
  'M2 17.2V6.2C2 4.25 2.9 3.4 4.8 3.4H7.1C8.2 3.4 8.9 3.65 9.75 4.4L10.75 5.28C11.45 5.9 12.05 6.2 13.3 6.2H16.8C19.55 6.2 20.5 7.05 20.5 9.8V17.2C20.5 19.95 19.55 20.8 16.8 20.8H5.6C2.9 20.8 2 19.95 2 17.2Z'

// Both paths have the same commands and lower edge, so the flap can turn
// outward around its base while the back and the tab stay in place.
const FLAP_BASE = 'C20.5 19.95 19.55 20.8 16.8 20.8H5.6C2.9 20.8 2 19.95 2 17.2Z'
const FLAP_CLOSED = `M2 11C2 11 2 11 2 11H20.5C20.5 11 20.5 11 20.5 11L20.5 17.2${FLAP_BASE}`
const FLAP_OPEN = `M4.4 11C4.75 10.15 5.35 9.75 6.25 9.75H21.1C22.25 9.75 22.8 10.5 22.4 11.6L20.5 17.2${FLAP_BASE}`
const FLAP_TRANSITION = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const }

export function FoldersIcon({ open, selected }: { open: boolean; selected: boolean }) {
  const id = useId()
  const reduceInApp = useInterfaceSettings((state) => state.reduceMotion)
  const reduceInSystem = useMediaQuery('(prefers-reduced-motion: reduce)', undefined, {
    getInitialValueInEffect: false,
  })
  const path = open ? FLAP_OPEN : FLAP_CLOSED
  const flap = `${id}-flap`
  const behindFlap = `${id}-back`

  return (
    <svg
      width={20}
      height={20}
      viewBox={ICON_VIEW_BOX}
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-folder-icon-selected={selected}
    >
      <defs>
        {reduceInApp || reduceInSystem ? (
          <path id={flap} d={path} />
        ) : (
          <motion.path
            id={flap}
            initial={false}
            animate={{ d: path }}
            transition={FLAP_TRANSITION}
          />
        )}
        <mask id={behindFlap}>
          <rect width="24" height="24" x="0" y="0" fill="white" stroke="none" />
          <use href={`#${flap}`} fill="black" stroke="black" strokeWidth={ICON_STROKE_WIDTH} />
        </mask>
      </defs>
      <path d={BACK} mask={`url(#${behindFlap})`} />
      <use href={`#${flap}`} />
    </svg>
  )
}
