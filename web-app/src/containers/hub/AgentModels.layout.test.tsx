import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { seedServiceHub } from '@/test/service-hub'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  DEFAULT_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'
import AgentModels from './AgentModels'

vi.mock('@/hooks/useAgentModelSelection', () => ({
  useAgentModelSelection: () => ({ busy: false, error: '', select: vi.fn() }),
}))
vi.mock('@/hooks/useRecommendedDownloads', () => ({
  useRecommendedListDownloads: () => ({ items: [] }),
}))
vi.mock('@/containers/dialogs/AddCloudProviderDialog', () => ({
  AddCloudProviderDialog: () => null,
}))

afterEach(() => {
  setFontSize(DEFAULT_FONT_SIZE)
  setTheme('light')
})

for (const theme of ['light', 'dark'] as const) {
  it.each([DEFAULT_FONT_SIZE, XL_FONT_SIZE])(
    `keeps Agent actions reachable with long model names in ${theme} at %s`,
    async (size) => {
      seedServiceHub()
      setTheme(theme)
      setFontSize(size)
      const name = 'owner/' + 'a-long-repo-name-'.repeat(7)
      useModelProvider.setState({
        selectedModel: { id: name, capabilities: [] } as Model,
        providers: [
          {
            provider: 'llamacpp-upstream',
            settings: [],
            active: true,
            models: Array.from({ length: 10 }, (_, i) => ({
              id: name + i,
              capabilities: ['tools'],
            })),
          } as ModelProvider,
        ],
      })
      render(
        withTranslations(<AgentModels onClose={vi.fn()} onChat={vi.fn()} />)
      )
      const dialog = screen.getByRole('dialog')
      await settle(dialog)
      expectNoHorizontalOverflow(dialog)
      expect(
        screen.getAllByRole('button', { name: 'Use in Agent' })
      ).toHaveLength(10)
      const chat = screen.getByRole('button', { name: 'Continue in Chat' })
      expect(chat.getBoundingClientRect().bottom).toBeLessThan(
        dialog.getBoundingClientRect().bottom
      )
    }
  )
}
