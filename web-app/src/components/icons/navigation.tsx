import { glyph } from './glyph'

export { AudioLines, Image, Search } from './downloads'
export { RoundedFolder as Folder } from './setup'

// Rounded navigation outlines from the Atomic Chat prototype (Iconoir, MIT).
const sidebarFrame =
  'M 6.4 4 H 17.6 C 18.96 4 19.912 4 20.456 4.544 S 21 6.04 21 7.4 V 16.6 C 21 17.96 21 18.912 20.456 19.456 S 18.96 20 17.6 20 H 6.4 C 5.04 20 4.088 20 3.544 19.456 S 3 17.96 3 16.6 V 7.4 C 3 6.04 3 5.088 3.544 4.544 S 5.04 4 6.4 4 Z'
export const SidebarCollapse = glyph(sidebarFrame, 'M8.6 4V20')
export const SidebarExpand = glyph(sidebarFrame, 'M7.2 8V16')
export const Results = glyph(sidebarFrame, 'M7 9H17M7 14.5H13')

export const Home = glyph(
  'M3 10.1Q3 7.9 5 6.7L10 3.6Q12 2.4 14 3.6L19 6.7Q21 7.9 21 10.1V17Q21 21 17 21H7Q3 21 3 17Z',
  'M9 21V16.8a3 3 0 0 1 6 0V21'
)
export const Server = glyph(
  'M6 4H18C21.2 4 22 4.8 22 8V12C22 15.2 21.2 16 18 16H6C2.8 16 2 15.2 2 12V8C2 4.8 2.8 4 6 4Z',
  'M6 20H18M16.5 10h.01'
)
const tile = (x: number, y: number) =>
  `M${x + 2.5} ${y}h2q2.5 0 2.5 2.5v2q0 2.5-2.5 2.5h-2q-2.5 0-2.5-2.5v-2q0-2.5 2.5-2.5Z`
export const Models = glyph(tile(3, 3), tile(14, 3), tile(3, 14), tile(14, 14))

export const NewChat = glyph(
  'M11 4H8.2C5 4 3.5 5 3.5 8.3V16.2C3.5 19.5 5 20.5 8.3 20.5H15.8C19 20.5 20.5 19.5 20.5 16.2V13.7',
  'M9 15.8L9.6 12.1L17.75 3.95C18.6 3.1 19.75 3.05 20.6 3.9S21.4 5.9 20.55 6.75L12.4 14.9Z'
)

export const Video = glyph(
  'M5.5 6H12.4C14.65 6 15.6 6.85 15.6 9.1V9.8L20.3 6.9Q21.75 6 21.75 7.65V16.35Q21.75 18 20.3 17.1L15.6 14.2V14.9C15.6 17.15 14.65 18 12.4 18H5.5C3.25 18 2.25 17 2.25 14.75V9.25C2.25 7 3.25 6 5.5 6Z'
)
