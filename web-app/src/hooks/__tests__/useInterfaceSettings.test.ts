import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { migrateFontSize, useInterfaceSettings } from '../useInterfaceSettings'

// Mock constants
vi.mock('@/constants/localStorage', () => ({
  localStorageKey: {
    settingInterface: 'setting-appearance',
  },
}))

vi.mock('../useTheme', () => ({
  useTheme: {
    getState: vi.fn(() => ({ isDark: false, setTheme: vi.fn(async () => {}) })),
    setState: vi.fn(),
    subscribe: vi.fn(),
    destroy: vi.fn(),
  },
}))

// Mock zustand persist
vi.mock('zustand/middleware', () => ({
  persist: (fn: any) => fn,
  createJSONStorage: () => ({
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  }),
}))

// Mock global constants
Object.defineProperty(global, 'IS_WINDOWS', { value: false, writable: true })
Object.defineProperty(global, 'IS_LINUX', { value: false, writable: true })
Object.defineProperty(global, 'IS_MACOS', { value: false, writable: true })
Object.defineProperty(global, 'IS_TAURI', { value: false, writable: true })
Object.defineProperty(global, 'IS_WEB_APP', { value: false, writable: true })

describe('useInterfaceSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should initialize with default values', () => {
    const { result } = renderHook(() => useInterfaceSettings())

    expect(result.current.fontSize).toBe('16px')
    expect(result.current.accentColor).toBe('primary')
    expect(typeof result.current.setFontSize).toBe('function')
    expect(typeof result.current.setAccentColor).toBe('function')
    expect(typeof result.current.resetInterface).toBe('function')
  })

  it('should update font size', () => {
    const { result } = renderHook(() => useInterfaceSettings())

    act(() => {
      result.current.setFontSize('16px')
    })

    expect(result.current.fontSize).toBe('16px')
  })

  describe('accent color', () => {
    it('should update accent color', () => {
      const { result } = renderHook(() => useInterfaceSettings())

      act(() => {
        result.current.setAccentColor('primary')
      })

      expect(result.current.accentColor).toBe('primary')
    })

    it('should not update for invalid accent color', async () => {
      const { result } = renderHook(() => useInterfaceSettings())

      // First reset to default state
      await act(async () => {
        await result.current.resetInterface()
      })

      const currentColor = result.current.accentColor

      act(() => {
        result.current.setAccentColor('invalid' as any)
      })

      // Should remain unchanged
      expect(result.current.accentColor).toBe(currentColor)
    })
  })

  it('should reset interface settings to defaults', async () => {
    const { result } = renderHook(() => useInterfaceSettings())

    // Change some values first
    act(() => {
      result.current.setFontSize('20px')
      result.current.setFontFamily('swiss')
      result.current.setSwissAlternateA(false)
      result.current.setSwissAlternateAsterisk(false)
      result.current.setKeepTabsOnClose(false)
      result.current.setConfirmQuit(false)
      result.current.setComposerLayout('compact')
      result.current.setReduceMotion(true)
      result.current.setReduceTransparency(true)
      result.current.setAccentColor('primary')
    })

    expect(result.current.composerLayout).toBe('compact')
    expect(result.current.reduceMotion).toBe(true)
    expect(result.current.reduceTransparency).toBe(true)

    // Reset
    await act(async () => {
      await result.current.resetInterface()
    })

    expect(result.current.fontSize).toBe('16px')
    expect(result.current.accentColor).toBe('primary')
    expect(result.current).toMatchObject({
      fontFamily: 'system', swissAlternateA: true, swissAlternateAsterisk: true,
      keepTabsOnClose: true, confirmQuit: true,
    })
    expect(result.current.composerLayout).toBe('standard')
    expect(result.current.reduceMotion).toBe(false)
    expect(result.current.reduceTransparency).toBe(false)
  })

  describe('Reset interface functionality', () => {
    beforeEach(() => {
      // Mock document.documentElement.style.setProperty
      Object.defineProperty(document.documentElement, 'style', {
        value: {
          setProperty: vi.fn(),
        },
        writable: true,
      })
    })

    it('should reset CSS variables when resetInterface is called', async () => {
      const { result } = renderHook(() => useInterfaceSettings())

      await act(async () => {
        await result.current.resetInterface()
      })

      expect(document.documentElement.style.setProperty).toHaveBeenCalledWith(
        '--font-size-base',
        '16px'
      )
    })
  })

  describe('Type checking', () => {
    it('should only accept valid font sizes', () => {
      const { result } = renderHook(() => useInterfaceSettings())

      // These should work
      act(() => {
        result.current.setFontSize('14px')
      })
      expect(result.current.fontSize).toBe('14px')

      act(() => {
        result.current.setFontSize('16px')
      })
      expect(result.current.fontSize).toBe('16px')

      act(() => {
        result.current.setFontSize('18px')
      })
      expect(result.current.fontSize).toBe('18px')
    })
  })

  describe('migrateFontSize', () => {
    it('preserves the labels chosen on the original size scale', () => {
      expect(migrateFontSize('14px', 0)).toBe('14px')
      expect(migrateFontSize('15px', 0)).toBe('16px')
      expect(migrateFontSize('16px', 0)).toBe('16px')
      expect(migrateFontSize('18px', 0)).toBe('18px')
      expect(migrateFontSize('20px', 0)).toBe('20px')
    })

    it('upgrades the small version-1 defaults while preserving size labels', () => {
      expect(migrateFontSize('12px', 1)).toBe('14px')
      expect(migrateFontSize('13px', 1)).toBe('16px')
      expect(migrateFontSize('16px', 1)).toBe('18px')
      expect(migrateFontSize('20px', 1)).toBe('20px')
    })

    it('keeps current sizes stable across reloads and uses Medium as fallback', () => {
      for (const size of ['14px', '16px', '18px', '20px']) {
        expect(migrateFontSize(size, 2)).toBe(size)
      }
      expect(migrateFontSize('13px', 2)).toBe('16px')
      expect(migrateFontSize(undefined, 0)).toBe('16px')
    })
  })
})
