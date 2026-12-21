import { createContext } from 'react'
import type { SettingsSearchResult } from './settings-catalog'

export const SettingsCategoryContext = createContext<string | null>(null)

export const SettingsSearchContext = createContext<{
  returnToPrevious?: () => void
  query: string
  setQuery: (query: string) => void
  results: SettingsSearchResult[]
  select: (result?: SettingsSearchResult) => void
  focusSearch: boolean
  didFocus: () => void
}>({
  query: '',
  setQuery: () => {},
  results: [],
  select: () => {},
  focusSearch: false,
  didFocus: () => {},
})
