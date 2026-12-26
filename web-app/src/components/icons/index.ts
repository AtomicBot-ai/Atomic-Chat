import * as Pack from 'iconoir-react'
import { withIconoir } from './iconoir'
// Canonical import for desktop UI. Legacy names below are backed by Iconoir.
export * from './lucide'
export * from './tabler'
export type { InterfaceIcon } from './iconoir'
export const ScheduleConfirmed = /* @__PURE__ */ withIconoir(Pack.CalendarCheck, 'calendar-check')
export const ProjectDragHandle = /* @__PURE__ */ withIconoir(Pack.DotsGrid3x3, 'dots-grid3x3')
