/** Iconoir Check and Minus paths with normalized lengths for stroke animation. */
export function CheckStroke({ className }: { className?: string }) {
  return <path className={className} pathLength="1" d="M5 13L9 17L19 7" />
}

export function MinusStroke({ className }: { className?: string }) {
  return <path className={className} d="M6 12H18" />
}
