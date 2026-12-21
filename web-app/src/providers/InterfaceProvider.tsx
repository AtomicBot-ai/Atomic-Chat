import { useEffect } from 'react'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { useTheme } from '@/hooks/useTheme'
import { ACCENT_COLORS } from '@/hooks/useInterfaceSettings'

/**
 * InterfaceProvider ensures interface settings are applied on every page load
 * This component should be mounted at the root level of the application
 */
export function InterfaceProvider() {
  const { fontSize, accentColor, reduceMotion, reduceTransparency } =
    useInterfaceSettings()
  const { isDark } = useTheme()

  // Apply interface settings on mount and when they change
  useEffect(() => {
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion)
    document.documentElement.toggleAttribute(
      'data-reduce-transparency',
      reduceTransparency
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
