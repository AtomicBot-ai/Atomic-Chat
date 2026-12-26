import '@/styles/swiss.css'
import { useEffect, useLayoutEffect } from 'react'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useTheme } from '@/hooks/useTheme'
import { ACCENT_COLORS } from '@/hooks/useInterfaceSettings'

/**
 * InterfaceProvider ensures interface settings are applied on every page load
 * This component should be mounted at the root level of the application
 */
export function InterfaceProvider() {
  const {
    fontSize,
    accentColor,
    reduceMotion,
    reduceTransparency,
    fontFamily,
    swissAlternateA,
    swissAlternateAsterisk,
  } = useInterfaceSettings()
  const { isDark } = useTheme()

  useLayoutEffect(() => {
    const root = document.documentElement
    const swiss = fontFamily === 'swiss'
    root.toggleAttribute('data-swiss-font', swiss)
    root.toggleAttribute('data-swiss-alternate-a', swiss && swissAlternateA)
    root.toggleAttribute(
      'data-swiss-alternate-asterisk',
      swiss && swissAlternateAsterisk,
    )
    window.dispatchEvent(new Event('atomic:layout-change'))
  }, [fontFamily, swissAlternateA, swissAlternateAsterisk])

  // Apply interface settings on mount and when they change
  useEffect(() => {
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion)
    document.documentElement.toggleAttribute(
      'data-reduce-transparency',
      reduceTransparency,
    )
  }, [reduceMotion, reduceTransparency])

  useEffect(() => {
    document.documentElement.style.setProperty('--font-size-base', fontSize)
  }, [fontSize])

  // Apply accent color when it changes or theme changes
  useEffect(() => {
    const color = ACCENT_COLORS.find((c) => c.value === accentColor)
    if (!color) return

    const root = document.documentElement
    const sidebarColor = isDark ? color.sidebar.dark : color.sidebar.light

    root.style.setProperty('--sidebar', sidebarColor)
  }, [accentColor, isDark])

  return null
}
