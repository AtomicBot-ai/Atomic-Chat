import { BASELINE_PROVIDERS } from '@/constants/providers'

const registry = {
  schema_version: 1,
  updated_at: '',
  providers: BASELINE_PROVIDERS,
}

// The shared stores hydrate at import time. Give this standalone Vite document
// a throwaway inventory before loading them, including the offline registry.
// The application and other browser tabs keep their original localStorage.
const values = new Map([
  ['jan_provider_registry_cache_v1', JSON.stringify(registry)],
  ['jan_provider_registry_cache_ts_v1', String(Date.now())],
])
const storage: Storage = {
  get length() {
    return values.size
  },
  key: (index) => [...values.keys()][index] ?? null,
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => {
    values.set(key, String(value))
  },
  removeItem: (key) => {
    values.delete(key)
  },
  clear: () => {
    values.clear()
  },
}
Object.defineProperty(window, 'localStorage', {
  value: storage,
  configurable: true,
})
