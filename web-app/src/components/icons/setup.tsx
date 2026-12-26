import { glyph } from './glyph'

// Iconoir 7.12.2 (MIT) and the prototype's rounded variants.
export const ArrowLeft = glyph('M21 12L3 12M3 12L11.5 3.5M3 12L11.5 20.5')
export const Check = glyph('M5 13L9 17L19 7')
export const Download = glyph(
  'M6 20L18 20',
  'M12 4V16M12 16L15.5 12.5M12 16L8.5 12.5'
)
export const ChevronDown = glyph('M6 9L12 15L18 9')
export const ChevronRight = glyph('M9 6L15 12L9 18')
export const Copy = glyph(
  'M 12.5 9 H 16.5 C 17.9 9 18.88 9 19.44 9.56 S 20 11.1 20 12.5 V 16.5 C 20 17.9 20 18.88 19.44 19.44 S 17.9 20 16.5 20 H 12.5 C 11.1 20 10.12 20 9.56 19.44 S 9 17.9 9 16.5 V 12.5 C 9 11.1 9 10.12 9.56 9.56 S 11.1 9 12.5 9 Z',
  'M15 9V7.5C15 6.1 15 5.12 14.44 4.56S12.9 4 11.5 4H7.5C6.1 4 5.12 4 4.56 4.56S4 6.1 4 7.5V11.5C4 12.9 4 13.88 4.56 14.44S6.1 15 7.5 15H9'
)
export const ArrowRight = glyph('M3 12H21M21 12L12.5 3.5M21 12L12.5 20.5')
export const Pause = glyph('M6 4H9V20H6ZM15 4H18V20H15Z')
export const Play = glyph(
  'M6 4.8V19.2Q6 21 7.6 20.1L20 12.9Q21.6 12 20 11.1L7.6 3.9Q6 3 6 4.8Z'
)
export const Terminal = glyph('M4 6L10 12L4 18M12 18H20')
export const RefreshCircle = glyph(
  'M21 12a9 9 0 1 1-9-9',
  'M15 3H21V9M21 3L14 10'
)

const FOLDER_TAB =
  'M2 10V6.2C2 4.25 2.9 3.4 4.8 3.4H7.1C8.2 3.4 8.9 3.65 9.75 4.4L10.75 5.28C11.45 5.9 12.05 6.2 13.3 6.2H14'
const FOLDER_BOTTOM =
  'V17.2C22 19.95 21.1 20.8 18.4 20.8H5.6C2.9 20.8 2 19.95 2 17.2V10'
export const RoundedFolder = glyph(
  `${FOLDER_TAB}H18.4C21.1 6.2 22 7.05 22 9.8${FOLDER_BOTTOM}Z`,
  'M2 11H22'
)
const MEDIA_TOP_LEFT = 'M3 15V9.5C3 6.9 3 4.82 4.04 4.04S6.9 3 9.5 3H14.5'
export const RoundedOpenInWindow = glyph(
  `${MEDIA_TOP_LEFT}C17.1 3 18.92 3 19.96 4.04S21 6.9 21 9.5V14.5C21 17.1 21 19.18 19.96 19.96S17.1 21 14.5 21H8`,
  'M3.5 20.5L12 12M12 12V16M12 12H8'
)
export const Cpu = glyph(
  'M9 4H15Q20 4 20 9V15Q20 20 15 20H9Q4 20 4 15V9Q4 4 9 4Z',
  'M11 8H13Q16 8 16 11V13Q16 16 13 16H11Q8 16 8 13V11Q8 8 11 8Z',
  'M17 4V2M12 4V2M7 4V2M7 20V22M12 20V22M17 20V22M20 17H22M20 12H22M20 7H22M4 17H2M4 12H2M4 7H2'
)
