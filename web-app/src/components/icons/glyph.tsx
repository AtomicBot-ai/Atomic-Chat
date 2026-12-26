import type { ComponentPropsWithoutRef } from 'react'

// The prototype draws 24-unit glyphs at 90% of the icon slot.
export function glyph(...paths: string[]) {
  return function Glyph({
    size = 14,
    ...props
  }: ComponentPropsWithoutRef<'svg'> & { size?: number | string }) {
    return (
      <svg
        aria-hidden
        viewBox="-1.3333 -1.3333 26.6667 26.6667"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        {paths.map((path) => (
          <path key={path} d={path} />
        ))}
      </svg>
    )
  }
}
