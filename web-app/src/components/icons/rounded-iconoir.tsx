import { forwardRef, useId, type ComponentPropsWithoutRef } from 'react'

type SvgProps = ComponentPropsWithoutRef<'svg'>

function glyph(...paths: string[]) {
  return forwardRef<SVGSVGElement, SvgProps>(function Glyph(props, ref) {
    return (
      <svg
        ref={ref}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        {paths.map((path) => (
          <path key={path} d={path} />
        ))}
      </svg>
    )
  })
}

// Each Bézier corner is tangent to its edges, with curvature ramping up
// from zero. The corner span controls how far the rounding reaches.
function smoothBox(x: number, y: number, w: number, h: number, span: number) {
  const r = x + w
  const b = y + h
  const a = span * 0.4
  const c = span * 0.68
  const d = span * 0.16
  const n = (value: number) => +value.toFixed(3)
  return [
    `M ${n(x + span)} ${y} H ${n(r - span)}`,
    `C ${n(r - span + a)} ${y} ${n(r - span + c)} ${y} ${n(r - d)} ${n(y + d)}`,
    `S ${r} ${n(y + span - a)} ${r} ${n(y + span)} V ${n(b - span)}`,
    `C ${r} ${n(b - span + a)} ${r} ${n(b - span + c)} ${n(r - d)} ${n(b - d)}`,
    `S ${n(r - span + a)} ${b} ${n(r - span)} ${b} H ${n(x + span)}`,
    `C ${n(x + span - a)} ${b} ${n(x + span - c)} ${b} ${n(x + d)} ${n(b - d)}`,
    `S ${x} ${n(b - span + a)} ${x} ${n(b - span)} V ${n(y + span)}`,
    `C ${x} ${n(y + span - a)} ${x} ${n(y + span - c)} ${n(x + d)} ${n(y + d)}`,
    `S ${n(x + span - a)} ${y} ${n(x + span)} ${y} Z`,
  ].join(' ')
}

const MEDIA_FRAME = smoothBox(3, 3, 18, 18, 6.5)
const MEDIA_TOP_LEFT = 'M3 15V9.5C3 6.9 3 4.82 4.04 4.04S6.9 3 9.5 3H14.5'
const MEDIA_SUN = 'M16 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'
const PAGE_TOP =
  'M20 12V8C20 6.9 19.75 6.2 19 5.45L16.55 3C15.8 2.25 15.1 2 14 2H9'
const PAGE_LEFT = 'C7 2 5.6 2 4.8 2.8S4 5 4 7V17C4 19 4 20.4 4.8 21.2S7 22 9 22'
const PAGE_FOLD = 'M16 2.55V4.5Q16 6 17.5 6H19.45'
const PAGE_LINES = 'M8 10H16M8 6H12M8 14H11'
const FOLDER_TAB =
  'M2 10V6.2C2 4.25 2.9 3.4 4.8 3.4H7.1C8.2 3.4 8.9 3.65 9.75 4.4L10.75 5.28C11.45 5.9 12.05 6.2 13.3 6.2H14'
const FOLDER_BOTTOM =
  'V17.2C22 19.95 21.1 20.8 18.4 20.8H5.6C2.9 20.8 2 19.95 2 17.2V10'
const OPEN_FOLDER_BACK = `${FOLDER_TAB}H16.6C19 6.2 19.8 7.1 19.8 9.4V10`
const OPEN_FOLDER_FLAP = 'L4.4 11.2C4.7 10.45 5.35 10 6.2 10H19.8'
const OPEN_FOLDER_BASE =
  'H20.8C21.85 10 22.55 10.65 22.13 11.7L19.5 18.25C18.8 20 17.8 20.8 15.8 20.8H5.6C2.9 20.8 2 19.95 2 17.2'

// Iconoir 7.12.2 (MIT), with adapted contours for Atomic Chat.
export const RoundedMediaImage = glyph(
  MEDIA_FRAME,
  'M3 16L10 13L20.9 18',
  MEDIA_SUN
)
export const RoundedMediaVideo = glyph(
  MEDIA_FRAME,
  'M9.9 8.51Q9 8.01 9 9.03V14.97Q9 15.99 9.9 15.49L15.09 12.52Q16 12 15.09 11.48Z'
)
export const RoundedMediaImagePlus = glyph(
  `${MEDIA_TOP_LEFT}C17.1 3 18.92 3 19.96 4.04S21 6.9 21 9.5V13M3 15V15.5C3 17.7 3 19.24 3.88 20.12S6.3 21 8.5 21H13`,
  'M3 16L10 13L15.5 15.5M16 19H22M19 16V22',
  MEDIA_SUN
)
export const RoundedMediaImageList = glyph(
  smoothBox(7, 7, 14, 14, 4.3),
  'M18 4H8C5.25 4 4 4.4 4 7V18M7 16.8L12.44 15L20.86 18M16.5 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'
)
const videoCameraOutline = (lens: string) =>
  `M5.5 6H12.4C14.65 6 15.6 6.85 15.6 9.1V9.8${lens}L15.6 14.2V14.9C15.6 17.15 14.65 18 12.4 18H5.5C3.25 18 2.25 17 2.25 14.75V9.25C2.25 7 3.25 6 5.5 6Z`
export const VIDEO_CAMERA_OUTLINE = videoCameraOutline(
  'L20.3 6.9Q21.75 6 21.75 7.65V16.35Q21.75 18 20.3 17.1'
)
export const VIDEO_CAMERA_FOCUS_OUTLINE = videoCameraOutline(
  'L21.9 5.95Q23.35 5.05 23.35 6.7V17.3Q23.35 18.95 21.9 18.05'
)
export const RoundedVideoCamera = glyph(VIDEO_CAMERA_OUTLINE)
export const RoundedFolder = glyph(
  `${FOLDER_TAB}H18.4C21.1 6.2 22 7.05 22 9.8${FOLDER_BOTTOM}Z`,
  'M2 11H22'
)
export const RoundedFolderOpen = glyph(
  `${OPEN_FOLDER_BACK}M2 10V17.2`,
  `M2 17.2${OPEN_FOLDER_FLAP}${OPEN_FOLDER_BASE}Z`
)
export const RoundedFolderPlus = glyph(
  FOLDER_TAB,
  'M2 11H18C20.7 11 22 11.15 22 13.4' + FOLDER_BOTTOM,
  'M18 6H22M20 4V8'
)
export const RoundedFolderWarning = glyph(
  `${FOLDER_TAB}M2 11H14M22 7${FOLDER_BOTTOM}`,
  'M18 3V7M18 11H18.01'
)
export const RoundedFolderSettings = glyph(
  `${FOLDER_TAB}H18.4C21.1 6.2 22 7.05 22 9.8V13.5M2 11H22M2 10V17.2C2 19.95 2.9 20.8 5.6 20.8H12`,
  'M16.5 19a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0Z'
)
const GLOBE_CONTOUR = 'M12 2.4a9.6 9.6 0 1 1 0 19.2 9.6 9.6 0 0 1 0-19.2Z'
const GLOBE_GRID =
  'M12 2.4C9.1 4.8 7.7 8.2 7.7 12S9.1 19.2 12 21.6M12 2.4C14.9 4.8 16.3 8.2 16.3 12S14.9 19.2 12 21.6M2.4 12H21.6'
export const RoundedGlobe = glyph(GLOBE_CONTOUR, GLOBE_GRID)
// One continuous outline, with six rounded teeth.
const SETTINGS_CONTOUR =
  'M8.28 5.55C9.20 5.01 9.35 4.50 9.61 3.63C9.80 2.88 10.15 2.60 10.95 2.60H13.05C13.85 2.60 14.20 2.88 14.39 3.63C14.65 4.50 14.80 5.01 15.72 5.55' +
    'C16.65 6.08 17.17 5.96 18.05 5.75C18.80 5.53 19.22 5.70 19.62 6.39L20.67 8.21C21.07 8.90 21.00 9.35 20.44 9.88C19.82 10.54 19.45 10.93 19.45 12.00' +
    'C19.45 13.07 19.82 13.46 20.44 14.12C21.00 14.65 21.07 15.10 20.67 15.79L19.62 17.61C19.22 18.30 18.80 18.47 18.05 18.25C17.17 18.04 16.65 17.92 15.72 18.45' +
    'C14.80 18.99 14.65 19.50 14.39 20.37C14.20 21.12 13.85 21.40 13.05 21.40H10.95C10.15 21.40 9.80 21.12 9.61 20.37C9.35 19.50 9.20 18.99 8.28 18.45' +
    'C7.35 17.92 6.83 18.04 5.95 18.25C5.20 18.47 4.78 18.30 4.38 17.61L3.33 15.79C2.93 15.10 3.00 14.65 3.56 14.12C4.18 13.46 4.55 13.07 4.55 12.00' +
    'C4.55 10.93 4.18 10.54 3.56 9.88C3.00 9.35 2.93 8.90 3.33 8.21L4.38 6.39C4.78 5.70 5.20 5.53 5.95 5.75C6.83 5.96 7.35 6.08 8.28 5.55Z'
const SETTINGS_CENTER = 'M12 8.95a3.05 3.05 0 1 1 0 6.1 3.05 3.05 0 0 1 0-6.1Z'
export const RoundedSettings = glyph(SETTINGS_CONTOUR, SETTINGS_CENTER)
export const RoundedWrench = glyph(
  'M8.35 11.45C7.24 8.97 7.85 6.18 9.78 4.26C11.65 2.4 14.2 1.97 16.48 2.7Q17.03 2.88 16.6 3.31L13.77 6.14Q13.15 6.76 13.5 7.55L14.2 9.14Q14.35 9.48 14.69 9.63L16.21 10.28Q17 10.62 17.61 10L20.35 7.27Q20.81 6.81 20.98 7.46C21.55 9.71 20.95 12.16 19.17 13.94C17.26 15.85 14.55 16.32 12.17 15.33L6.08 21.42A2.65 2.65 0 0 1 2.33 17.67Z'
)
export const RoundedPlug = glyph(
  'M7 7.8H17C17.6 7.8 18 8.2 18 8.8V11.2C18 14.85 15.66 17 12 17S6 14.85 6 11.2V8.8C6 8.2 6.4 7.8 7 7.8Z',
  'M8.6 3V7.8M15.4 3V7.8M12 17V21.2'
)
const SHIELD_CONTOUR =
  'M12.45 2.95L19.5 5.55Q20.2 5.8 20.2 6.55V13.1C20.2 16.65 18.15 18.4 12.53 21.45Q12 21.75 11.47 21.45C5.85 18.4 3.8 16.65 3.8 13.1V6.55Q3.8 5.8 4.5 5.55L11.55 2.95Q12 2.77 12.45 2.95Z'
const SHIELD_ALERT_MARK = 'M12 8.2V12.6M12 16H12.01'
export const RoundedShield = glyph(SHIELD_CONTOUR)
export const RoundedShieldAlert = glyph(SHIELD_CONTOUR, SHIELD_ALERT_MARK)
export const RoundedAppWindow = glyph(
  smoothBox(2.5, 4, 19, 16, 3.8),
  'M2.5 10H21.5M6.9 7H6.91M10.5 7H10.51'
)
const COMMAND_MARK =
  'M10.25 15.5V8.5a1.75 1.75 0 1 0-1.75 1.75h7a1.75 1.75 0 1 0-1.75-1.75v7a1.75 1.75 0 1 0 1.75-1.75h-7a1.75 1.75 0 1 0 1.75 1.75Z'
export const RoundedCommandSquare = glyph(
  smoothBox(2.6, 2.6, 18.8, 18.8, 4.35),
  COMMAND_MARK
)
export const RoundedPuzzle = glyph(
  'M10 5V4a2 2 0 0 1 4 0v1H15.8C17.08 5 17.98 5 18.488 5.512S19 6.92 19 8.2V10H20a2 2 0 0 1 0 4h-1V15.8C19 17.08 19 17.98 18.488 18.488S17.08 19 15.8 19H14v1a2 2 0 0 1-4 0v-1H7.2C5.92 19 5.024 19 4.512 18.488S4 17.08 4 15.8V14h1a2 2 0 0 0 0-4H4V8.2C4 6.92 4 6.024 4.512 5.512S5.92 5 7.2 5Z'
)
export const RoundedViewGrid = glyph(
  smoothBox(3, 3, 7, 7, 2.55),
  smoothBox(14, 3, 7, 7, 2.55),
  smoothBox(3, 14, 7, 7, 2.55),
  smoothBox(14, 14, 7, 7, 2.55)
)
const SIDEBAR_FRAME = smoothBox(3, 4, 18, 16, 3.4)
export const RoundedSidebar = glyph(SIDEBAR_FRAME, 'M8.6 4V20')
export const RoundedSidebarExpand = glyph(SIDEBAR_FRAME, 'M7.2 8V16')
export const RoundedCopy = glyph(
  smoothBox(9, 9, 11, 11, 3.5),
  'M15 9V7.5C15 6.1 15 5.12 14.44 4.56S12.9 4 11.5 4H7.5C6.1 4 5.12 4 4.56 4.56S4 6.1 4 7.5V11.5C4 12.9 4 13.88 4.56 14.44S6.1 15 7.5 15H9'
)
const FULL_PAGE = `${PAGE_TOP}${PAGE_LEFT}H15C17 22 18.4 22 19.2 21.2S20 19 20 17V12Z`
export const RoundedPage = glyph(
  FULL_PAGE,
  PAGE_FOLD,
  'M8 10H16M8 14H12M8 18H16'
)
export const RoundedEmptyPage = glyph(FULL_PAGE, PAGE_FOLD)
export const RoundedPageSearch = glyph(
  `${PAGE_TOP}${PAGE_LEFT}H11`,
  PAGE_FOLD,
  PAGE_LINES,
  'M20.5 20.5L22 22M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
)
export const RoundedMultiplePages = glyph(
  'M7 2H14.7Q16.5 2 17.5 3L20 5.5Q21 6.5 21 8V19',
  'M3 17.5V9.5C3 6.6 3.4 5 7 5H12.8Q14.3 5 15.3 6L17 7.7Q18 8.7 18 10.2V17.5C18 19.3 18 20.56 17.28 21.28S15.3 22 13.5 22H7.5C5.7 22 4.44 22 3.72 21.28S3 19.3 3 17.5Z',
  'M14 5.2V7.8Q14 9 15.2 9H17.85M7 10H10M7 14H8M7 18H14'
)
export const RoundedTerminal = glyph(
  smoothBox(2, 4, 20, 16, 5),
  'M6 8L10 12L6 16M13 16H18'
)
export const RoundedCodeSquare = glyph(
  MEDIA_FRAME,
  'M10 7H9.33a2 2 0 0 0-2 2v1.9C7.33 11.44 6 12 6 12s1.33.56 1.33 1.1V15a2 2 0 0 0 2 2H10',
  'M14 7h.67a2 2 0 0 1 2 2v1.9c0 .54 1.33 1.1 1.33 1.1s-1.33.56-1.33 1.1V15a2 2 0 0 1-2 2H14'
)
export const RoundedSquare = glyph(MEDIA_FRAME)
export const RoundedXmarkSquare = glyph(
  MEDIA_FRAME,
  'M9.9 9.9l4.2 4.2M14.1 9.9l-4.2 4.2'
)
export const RoundedUploadSquare = glyph(
  MEDIA_FRAME,
  'M6 18H18M12 14V6m0 0 3.5 3.5M12 6 8.5 9.5'
)
export const RoundedOpenInWindow = glyph(
  `${MEDIA_TOP_LEFT}C17.1 3 18.92 3 19.96 4.04S21 6.9 21 9.5V14.5C21 17.1 21 19.18 19.96 19.96S17.1 21 14.5 21H8`,
  'M3.5 20.5L12 12M12 12V16M12 12H8'
)
export const RoundedCpu = glyph(
  smoothBox(4, 4, 16, 16, 4.7),
  smoothBox(8, 8, 8, 8, 2.8),
  'M17 4V2M12 4V2M7 4V2M7 20V22M12 20V22M17 20V22M20 17H22M20 12H22M20 7H22M4 17H2M4 12H2M4 7H2'
)
const SERVER_FACE = smoothBox(2, 4, 20, 12, 4)
const SERVER_LIGHT_CUTOUT = 'M17.65 10a1.15 1.15 0 1 0-2.3 0 1.15 1.15 0 0 0 2.3 0Z'
export const RoundedServer = forwardRef<SVGSVGElement, SvgProps>(
  function RoundedServer(props, ref) {
    return (
      <svg
        ref={ref}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        <path d={SERVER_FACE} />
        <path d="M6 20H18" />
        <path d="M16.5 10h.01" data-server-part="status-light" />
        <path
          d={`${SERVER_FACE} ${SERVER_LIGHT_CUTOUT}`}
          stroke="none"
          fill="currentColor"
          fillRule="evenodd"
          fillOpacity={0}
          data-server-part="body-fill"
        />
      </svg>
    )
  }
)
export const RoundedMail = glyph(
  smoothBox(2, 5, 20, 14, 4.2),
  'M7 9L12 12.5L17 9'
)
export const RoundedTable = glyph(
  smoothBox(3, 3, 18, 18, 4.25),
  'M3 8H21M3 12H21M3 16H21M8 3V21M12 3V21M16 3V21'
)

export const RoundedComputer = glyph(
  smoothBox(2, 3, 20, 14, 4.4),
  'M2 21H17M21 21H22'
)
export const RoundedStatsReport = glyph(
  MEDIA_FRAME,
  'M10 9H6M6 6H9M18 18L13.5 15L11 17L6 13',
  'M15.5 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'
)
export const RoundedSuitcase = glyph(
  smoothBox(2, 7, 20, 14, 4.4),
  'M8 7V5.4C8 3.8 8.4 3 10.4 3H13.6C15.6 3 16 3.8 16 5.4V7'
)
export const RoundedFloppyDisk = glyph(
  'M3 16V8C3 4.4 3.4 3 7 3H15.4Q17 3 18.1 4.1L19.9 5.9Q21 7 21 8.6V16C21 19.6 20.6 21 17 21H7C3.4 21 3 19.6 3 16Z',
  'M8 3V7.3Q8 9 9.7 9H14.3Q16 9 16 7.3V3.1M6 21V15.5Q6 13 8.5 13H15.5Q18 13 18 15.5V21'
)
export const RoundedPresentation = glyph(
  smoothBox(2, 4, 20, 14, 4.4),
  'M8.5 21.5L12 18L15.5 21.5M12 2V4M9 12V14M12 10V14M15 8V14'
)
export const RoundedHardDrive = glyph(
  'M2 13V17C2 20.2 2.5 21 6 21H18C21.5 21 22 20.2 22 17V13M2 13H22L19.47 4.57Q19 3 17.4 3H6.6Q5 3 4.53 4.57Z',
  'M6 17H6.01M10 17H10.01'
)
export const RoundedPrinter = glyph(
  'M6 10V5.8C6 3.8 6.5 3 8.8 3H15.2C17.5 3 18 3.8 18 5.8V10',
  smoothBox(3, 10, 18, 11, 4.1),
  'M7 17H17M17 13H17.01'
)
export const RoundedMultiWindow = glyph(
  smoothBox(7, 9, 15, 12, 4.1),
  'M6.5 16H6C3 16 2 15.4 2 12V8C2 4.6 3 4 6 4H13C16 4 17 4.6 17 8V9M10 12H11M5 7H6'
)
export const RoundedJournalPage = glyph(
  'M22 8V17C22 20.6 21.6 22 18 22H6C2.4 22 2 20.6 2 17V7C2 3.4 2.4 2 6 2H16C17.3 2 18.1 2.5 19 3.4L20.6 5C21.5 5.9 22 6.7 22 8Z',
  'M18 2.65V4.5Q18 6 19.5 6H21.4M6 6H14M6 10H18M13 14H18M13 18H18',
  smoothBox(6, 14, 3, 4, 1.1)
)

// The compact composer and sidebar use simpler silhouettes at small sizes.
const MIC_CRADLE =
  'M4.5 13.3C5.6 16.5 8.25 18.65 12 18.65S18.4 16.5 19.5 13.3M12 18.65V22'
export const RoundedMicrophone = forwardRef<SVGSVGElement, SvgProps>(
  function Microphone(props, ref) {
    return (
      <svg
        ref={ref}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        <path d="M8 6.2a4 4 0 0 1 8 0v5.3a4 4 0 0 1-8 0Z" />
        <path d={MIC_CRADLE} fill="none" />
      </svg>
    )
  }
)
export const RoundedMicrophoneMute = glyph(
  'M8 10.2v1.3a4 4 0 0 0 5.5 3.7M16 10.6V6.2a4 4 0 0 0-7.4-2.1',
  MIC_CRADLE,
  'M3 3L21 21'
)
export const RoundedNewChat = glyph(
  'M11 4H8.2C5 4 3.5 5 3.5 8.3V16.2C3.5 19.5 5 20.5 8.3 20.5H15.8C19 20.5 20.5 19.5 20.5 16.2V13.7',
  'M9 15.8L9.6 12.1L17.75 3.95C18.6 3.1 19.75 3.05 20.6 3.9S21.4 5.9 20.55 6.75L12.4 14.9Z'
)

// Solid states reuse the outline geometry when it can be filled. Interior
// lines are punched out so they remain readable on light and dark surfaces.
function solidGlyph(shape: string, cutout?: string, lines?: string) {
  return function SolidGlyph(props: SvgProps) {
    const mask = useId()
    return (
      <svg fill="currentColor" stroke="none" {...props}>
        {cutout && (
          <defs>
            <mask id={mask}>
              <rect width="24" height="24" fill="white" />
              <path
                d={cutout}
                fill="none"
                stroke="black"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </mask>
          </defs>
        )}
        <path
          d={shape}
          fillRule="evenodd"
          mask={cutout ? `url(#${mask})` : undefined}
        />
        {lines && (
          <path
            d={lines}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    )
  }
}

export const SolidAntenna = solidGlyph(
  'M12 6.8a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4ZM10.6 12.9H13.4L14.7 20.2Q14.9 21.2 13.9 21.2H10.1Q9.1 21.2 9.3 20.2Z',
  undefined,
  'M7.25 5.55a6.45 6.45 0 0 0 0 8.15m9.5-8.15a6.45 6.45 0 0 1 0 8.15M4.5 3.3a10 10 0 0 0 0 12.65m15-12.65a10 10 0 0 1 0 12.65'
)
export const SolidMediaImage = solidGlyph(
  `${MEDIA_FRAME} ${MEDIA_SUN}`,
  'M3.7 16L10 12.65L20 18'
)
export const SolidFolder = solidGlyph(
  `${FOLDER_TAB}H18.4C21.1 6.2 22 7.05 22 9.8${FOLDER_BOTTOM}Z`,
  'M4 10.6H20'
)
export const SolidFolderOpen = solidGlyph(
  `${OPEN_FOLDER_BACK}${OPEN_FOLDER_BASE}V10Z`,
  `M3 14.7${OPEN_FOLDER_FLAP}`
)
export const SolidSettings = solidGlyph(`${SETTINGS_CONTOUR} ${SETTINGS_CENTER}`)
export const SolidAppWindow = solidGlyph(
  `${smoothBox(2.5, 4, 19, 16, 3.8)} ${smoothBox(4.3, 10, 15.4, 8.2, 2)}`,
  'M6.9 7H6.91M10.5 7H10.51'
)
export const SolidCommandSquare = solidGlyph(
  smoothBox(2.6, 2.6, 18.8, 18.8, 4.35),
  COMMAND_MARK
)
export const SolidCpu = solidGlyph(
  `${smoothBox(4, 4, 16, 16, 4.7)} ${smoothBox(8.5, 8.5, 7, 7, 2.4)}`,
  undefined,
  'M17 4V2M12 4V2M7 4V2M17 20V22M12 20V22M7 20V22M20 17H22M20 12H22M20 7H22M4 17H2M4 12H2M4 7H2'
)

export const SolidPage = solidGlyph(
  FULL_PAGE,
  'M16 2.8V4.8Q16 6.2 17.4 6.2H19.3M8 10H16M8 14H12M8 18H16'
)

const HAND_CONTOUR =
  'M8.65 14.35L7.55 4.35C7.42 3.25 8.01 2.5 8.96 2.4C9.94 2.3 10.71 2.93 10.85 4.04L11.54 9.78' +
  'C11.66 8.8 12.31 8.21 13.13 8.22C14.05 8.23 14.59 8.9 14.73 9.85C14.98 9.15 15.59 8.86 16.23 8.94' +
  'C17.05 9.04 17.53 9.64 17.7 10.43C18 10.01 18.45 9.82 18.99 9.88C19.88 9.97 20.4 10.7 20.4 11.71V15.5' +
  'C20.4 19.34 18.52 21.55 14.67 21.55C12.21 21.55 10.59 20.86 9.15 19.44L4.25 14.75' +
  'C3.55 14.06 3.53 13.18 4.1 12.6C4.67 12.03 5.57 12.04 6.26 12.56L8.65 14.35Z'
const HAND_FINGERS = 'M11.54 9.78L11.89 13.1M14.73 9.85L14.94 13.13M17.7 10.43L17.82 13.42'
export const RoundedHand = glyph(HAND_CONTOUR, HAND_FINGERS)
export const SolidHand = solidGlyph(HAND_CONTOUR, HAND_FINGERS)
