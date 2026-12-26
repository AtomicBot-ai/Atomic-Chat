import { glyph } from './glyph'

export { Copy, Cpu, Download, Pause, Play } from './setup'
export { RoundedPuzzle as Puzzle } from './composer'

// Rounded outlines from the Atomic Chat prototype, adapted from Iconoir (MIT).
const frame =
  'M9.5 3h5C19.7 3 21 4.3 21 9.5v5c0 5.2-1.3 6.5-6.5 6.5h-5C4.3 21 3 19.7 3 14.5v-5C3 4.3 4.3 3 9.5 3Z'

export const HardDrive = glyph(
  'M2 13V17C2 20.2 2.5 21 6 21H18C21.5 21 22 20.2 22 17V13M2 13H22L19.47 4.57Q19 3 17.4 3H6.6Q5 3 4.53 4.57Z',
  'M6 17H6.01M10 17H10.01'
)
export const Box = glyph(
  'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 4v5'
)
export const PieChart = glyph(
  frame,
  'M10 9H6M6 6H9M18 18L13.5 15L11 17L6 13',
  'M15.5 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'
)
export const Image = glyph(
  frame,
  'M3 16L10 13L20.9 18M16 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'
)
export const Clapperboard = glyph(
  frame,
  'M9.9 8.51Q9 8.01 9 9.03V14.97Q9 15.99 9.9 15.49L15.09 12.52Q16 12 15.09 11.48Z'
)
export const AudioLines = glyph(
  'M1 14v-4q0-2 2-2h3l6.5-4.1Q14 3 14 5v14q0 2-1.5 1L6 16H3q-2 0-2-2ZM17.5 7.5q3 4 0 8M20.5 4.5q5 7 0 14'
)
export const Mic = glyph(
  'M8 6.2a4 4 0 0 1 8 0v5.3a4 4 0 0 1-8 0ZM4.5 13.3C5.6 16.5 8.25 18.65 12 18.65S18.4 16.5 19.5 13.3M12 18.65V22'
)
export const FileClock = glyph(
  'M20 12V8Q20 6.5 19 5.45L16.55 3Q15.5 2 14 2H9Q4 2 4 7V17Q4 22 9 22H11M16 2.55V4.5Q16 6 17.5 6H19.45',
  'M8 10H16M8 6H12M8 14H11M20.5 20.5L22 22M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
)
export const Zap = glyph('M13 10V3L5 14H11V21L19 10H13Z')
export const Search = glyph('M17 17L21 21M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0')
export const Trash2 = glyph(
  'M20 9l-2 11.35Q17.7 22 16 22H8q-1.7 0-2-1.65L4 9M3 6h18M8.6 6V4q0-2 2-2h2.8q2 0 2 2v2'
)
export const X = glyph('M6.75 17.25l10.5-10.5M6.75 6.75l10.5 10.5')
