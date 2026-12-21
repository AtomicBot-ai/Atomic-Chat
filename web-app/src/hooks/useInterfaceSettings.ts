import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { localStorageKey } from '@/constants/localStorage'
import { useTheme } from './useTheme'

export type FontSize = '12px' | '13px' | '16px' | '20px'

//* Single preset: neutral sidebar without the purple/brand accent (--primary from index.css)
const ACCENT_THUMB = '#737373'
export const ACCENT_COLORS = [
  {
    name: 'Primary',
    value: 'primary',
    thumb: ACCENT_THUMB,
    sidebar: { light: '#f5f5f5', dark: '#2c2c2c' },
  },
] as const

export type AccentColorValue = (typeof ACCENT_COLORS)[number]['value']
const DEFAULT_ACCENT_COLOR: AccentColorValue = 'primary'

const applyAccentColorToDOM = (colorValue: string, isDark: boolean) => {
  const color = ACCENT_COLORS.find((c) => c.value === colorValue)
  if (!color) return

  const root = document.documentElement
  const sidebarColor = isDark ? color.sidebar.dark : color.sidebar.light

  root.style.setProperty('--sidebar', sidebarColor)
}

type ComposerLayout = 'standard' | 'compact'

interface InterfaceSettingsState {
  composerLayout: ComposerLayout
  reduceMotion: boolean
  reduceTransparency: boolean
  setComposerLayout: (layout: ComposerLayout) => void
  setReduceMotion: (enabled: boolean) => void
  setReduceTransparency: (enabled: boolean) => void
  fontSize: FontSize
  accentColor: AccentColorValue
  setFontSize: (size: FontSize) => void
  setAccentColor: (color: AccentColorValue) => void
  resetInterface: () => Promise<void>
}

type InterfaceSettingsPersistedSlice = Omit<
  InterfaceSettingsState,
  | 'resetInterface'
  | 'setFontSize'
  | 'setAccentColor'
  | 'setComposerLayout'
  | 'setReduceMotion'
  | 'setReduceTransparency'
>

export const fontSizeOptions = [
  { label: 'Small', value: '12px' as FontSize },
  { label: 'Medium', value: '13px' as FontSize },
  { label: 'Large', value: '16px' as FontSize },
  { label: 'Extra Large', value: '20px' as FontSize },
]

// Default interface settings
const defaultFontSize: FontSize = '13px'

/**
 * Version 1 of the stored settings made the default type a fifth smaller.
 * A size saved before it moves to the option that now carries its label;
 * `15px` was Medium before that.
 */
const VERSION_0_FONT_SIZES: Record<string, FontSize> = {
  '14px': '12px',
  '15px': '13px',
  '16px': '13px',
  '18px': '16px',
  '20px': '20px',
}

/** The stored font size, read under the current option scale. */
export function migrateFontSize(saved: unknown, version: number): FontSize {
  if (typeof saved !== 'string') return defaultFontSize
  if (version < 1) return VERSION_0_FONT_SIZES[saved] ?? defaultFontSize
  return fontSizeOptions.some((option) => option.value === saved)
    ? (saved as FontSize)
    : defaultFontSize
}

const createDefaultInterfaceValues = (): InterfaceSettingsPersistedSlice => {
  return {
    composerLayout: 'standard',
    reduceMotion: false,
    reduceTransparency: false,
    fontSize: defaultFontSize,
    accentColor: DEFAULT_ACCENT_COLOR,
  }
}

const interfaceStorage = createJSONStorage<InterfaceSettingsState>(
  () => localStorage
)

export const useInterfaceSettings = create<InterfaceSettingsState>()(
  persist(
    (set) => {
      const defaultState = createDefaultInterfaceValues()
      return {
        ...defaultState,
        setComposerLayout: (composerLayout) => set({ composerLayout }),
        setReduceMotion: (reduceMotion) => set({ reduceMotion }),
        setReduceTransparency: (reduceTransparency) =>
          set({ reduceTransparency }),
        resetInterface: async () => {
          await useTheme.getState().setTheme('auto')
          const { isDark } = useTheme.getState()

          // Reset font size
          document.documentElement.style.setProperty(
            '--font-size-base',
            defaultFontSize
          )

          // Reset accent color preset
          applyAccentColorToDOM(DEFAULT_ACCENT_COLOR, isDark)

          // Update state
          set(defaultState)
        },

        setAccentColor: (color: AccentColorValue) => {
          const colorExists = ACCENT_COLORS.find((c) => c.value === color)
          if (!colorExists) return

          const { isDark } = useTheme.getState()
          applyAccentColorToDOM(color, isDark)
          set({ accentColor: color })
        },

        setFontSize: (size: FontSize) => {
          // Update CSS variable
          document.documentElement.style.setProperty('--font-size-base', size)
          // Update state
          set({ fontSize: size })
        },
      }
    },
    {
      name: localStorageKey.settingInterface,
      storage: interfaceStorage,
      version: 1,
      migrate: (persisted, version) => {
        const state = (persisted ??
          {}) as Partial<InterfaceSettingsPersistedSlice>
        return {
          ...state,
          fontSize: migrateFontSize(state.fontSize, version),
        } as InterfaceSettingsState
      },
      // Apply settings when hydrating from storage
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.fontSize = migrateFontSize(state.fontSize, 1)

          // Migrate accent: if the saved preset no longer exists — apply the only one
          const colorExists = ACCENT_COLORS.some(
            (c) => c.value === state.accentColor
          )
          if (!colorExists) {
            state.accentColor = DEFAULT_ACCENT_COLOR
          }

          // Apply font size from storage
          document.documentElement.style.setProperty(
            '--font-size-base',
            state.fontSize
          )

          const { isDark } = useTheme.getState()
          const accentColorValue = state.accentColor || DEFAULT_ACCENT_COLOR
          applyAccentColorToDOM(accentColorValue, isDark)
        }

        return state
      },
    }
  )
)

// Subscribe to theme changes to update accent color sidebar variant
let prevIsDark = useTheme.getState().isDark
useTheme.subscribe((state) => {
  if (state.isDark !== prevIsDark) {
    prevIsDark = state.isDark
    const { accentColor } = useInterfaceSettings.getState()
    applyAccentColorToDOM(accentColor, state.isDark)
  }
})
