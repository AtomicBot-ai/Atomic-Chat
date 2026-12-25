import { glyph } from './glyph'

export {
  AudioLines,
  Clapperboard,
  Cpu,
  Download,
  Mic,
  Search,
  Trash2,
} from './downloads'
export {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  RefreshCircle,
  RoundedOpenInWindow,
} from './setup'

// Match the prototype's rounded outlines and the shared 24-unit icon grid.
export const ChevronLeft = glyph('M15 6L9 12L15 18')
export const ChevronsUpDown = glyph('M7 8L12 3L17 8M7 16L12 21L17 16')
export const Plus = glyph('M5 12H19M12 5V19')
export const CircleCheck = glyph(
  'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
  'M7.5 12.5L10.5 15.5L16.5 9'
)
export const Cloud = glyph(
  'M6.5 19a4.5 4.5 0 1 1 .12-9 6.5 6.5 0 0 1 12.67 1.2A4 4 0 0 1 18 19Z'
)
export const Network = glyph(
  'M6 17L10.6 7M18 17L13.4 7M8 19H16',
  'M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM5 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
)
export const Radio = glyph(
  'M12 21V12M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  'M7.8 5.8a6 6 0 0 0 0 8.4M16.2 5.8a6 6 0 0 1 0 8.4M5 3a10 10 0 0 0 0 14M19 3a10 10 0 0 1 0 14'
)
export const Settings2 = glyph(
  'M3 7H6M10 7H21M3 17H14M18 17H21',
  'M6 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM14 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z'
)
export const TriangleAlert = glyph(
  'M10.3 4a2 2 0 0 1 3.4 0L22 18a2 2 0 0 1-1.7 3H3.7A2 2 0 0 1 2 18Z',
  'M12 9V13M12 17V17.01'
)
export const Refresh = glyph(
  'M3 11a9 9 0 0 1 15.4-5.3L21 8M21 3V8H16',
  'M21 13a9 9 0 0 1-15.4 5.3L3 16M3 21V16H8'
)
