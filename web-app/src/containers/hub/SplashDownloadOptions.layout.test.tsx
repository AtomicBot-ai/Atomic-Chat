import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { page } from '@vitest/browser/context'
import type { SplashCatalogProfile } from '@atomic-chat/core/contracts'
import {
  DEFAULT_FONT_SIZE,
  expectFits,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'
import { SplashDownloadOptions } from './SplashDownloadOptions'

const profile = vi.hoisted(() => ({
  id: 'qwen4-35b-a3b', format: 'gguf', quant: 'Q4_K_M', family: 'Qwen4-35B-A3B',
  target: { source: 'source', files: [] }, draft: { source: 'source', files: [] },
  card: { title: 'Qwen4 35B A3B' },
  recommended: true,
} as SplashCatalogProfile))

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))
vi.mock('@tauri-apps/api/event', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/event')>()),
  listen: async () => () => {},
}))
vi.mock('@/hooks/useServiceHub', async (original) => ({
  ...(await original<typeof import('@/hooks/useServiceHub')>()),
  useServiceHub: () => ({}),
}))
vi.mock('@/services/provider-registry', async (original) => ({
  ...(await original<typeof import('@/services/provider-registry')>()),
  getProvidersOrFallback: async () => ({ providers: [], source: 'baseline' }),
}))
vi.mock('@/services/model-catalog-registry', async (original) => ({
  ...(await original<typeof import('@/services/model-catalog-registry')>()),
  getBundledSeedCatalog: async () => null,
  getBundledSeedIndex: async () => null,
  getCatalogOrFallback: async () => ({ manifest: { models: [] }, source: 'baseline' }),
  getIndexOrFallback: async () => ({ payload: null, source: 'baseline' }),
}))
vi.mock('@/services/unified-model-catalog', () => ({ unifiedModelCatalog: async () => ({}) }))
vi.mock('@/services/splash/install', async (original) => ({
  ...(await original<typeof import('@/services/splash/install')>()),
  listSplashJobs: async () => [],
  checkSplashPlan: async () => ({
    disk: { transfer_bytes: 0 },
    memory: { source: 'unknown' },
    reasons: [],
    compatibility: 'metadata-compatible',
  }),
}))
vi.mock('@atomic-chat/core/client', async (original) => ({
  ...(await original<typeof import('@atomic-chat/core/client')>()),
  projectSplashCollection: () => ({
    profiles: [profile],
    sources: { source: { repo: 'AtomicChat/Qwen4-35B-A3B-GGUF', revision: 'a'.repeat(40), access: 'public' } },
  }),
}))

it.each([
  [1024, XL_FONT_SIZE, 'dark'],
  [1280, DEFAULT_FONT_SIZE, 'light'],
] as const)('fits the Splash Package menu and file selection at %ipx', async (width, font, theme) => {
  const file = 'Qwen4-35B-A3B-Uncensored-Long-Checkpoint-Version-IQ3_S.gguf'
  const repo = 'AtomicChat/Qwen4-35B-A3B-GGUF'
  await page.viewport(width, 800)
  setFontSize(font)
  setTheme(theme)
  render(withTranslations(
    <div data-testid="splash-card" style={{ width: width - 316 }}>
      <SplashDownloadOptions model={{
        model_name: repo, description: '', downloads: 0, is_mlx: false,
        splashCandidate: 'Qwen4-35B-A3B', splashProfiles: [profile],
        quants: [{ model_id: file, path: `https://huggingface.co/${repo}/resolve/main/${file}`, file_size: '29.8 GB' }],
      }} />
    </div>
  ))
  const card = screen.getByTestId('splash-card')
  const picker = screen.getByRole('button', { name: 'Package' })
  expectFits(picker, card)
  await act(settle)
  fireEvent.keyDown(picker, { key: 'Enter' })
  await act(settle)

  const menu = screen.getByRole('menu')
  expectNoHorizontalOverflow(menu)
  expect(within(menu).getByRole('menuitemradio', { name: /Q4_K_M/ })).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Long-Checkpoint-Version/ }))
  await act(settle)
  expect(screen.getByRole('button', { name: 'Check snapshot' })).toBeVisible()
  expectFits(screen.getByRole('button', { name: 'Package' }), card)
  expectNoHorizontalOverflow(card)
})
