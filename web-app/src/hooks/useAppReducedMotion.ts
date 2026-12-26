import { useReducedMotion } from 'motion/react'
import { useInterfaceSettings } from './useInterfaceSettings'

export function useAppReducedMotion() {
  const app = useInterfaceSettings((state) => state.reduceMotion)
  const system = useReducedMotion()
  return app || system === true
}
