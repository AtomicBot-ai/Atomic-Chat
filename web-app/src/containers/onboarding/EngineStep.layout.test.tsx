import { render, screen, within } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import i18n from '@/i18n/setup'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { EngineStep } from './steps/EngineStep'
import './onboarding.css'

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'groups the navigation directly below the engine choices at %ipx with %s text in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    await i18n.changeLanguage('ru')
    const refresh = vi
      .spyOn(useEngineVersionsStore.getState(), 'refresh')
      .mockResolvedValue()
    try {
      useOnboardingStore.getState().choose({
        provider: 'llamacpp-upstream',
        source: 'download',
        modelId: 'qwen',
        matchIds: ['qwen'],
        title: 'Qwen-Local-GGUF-Long-Context-Instruction-Tuned-Q4_K_M',
      })
      const { container } = render(
        withTranslations(
          <div className="ob-shell">
            <main className="ob-main">
              <div className="ob-content ob-model-step ob-engine-step">
                <p className="ob-note">2 / 2</p>
                <EngineStep finish={vi.fn()} back={vi.fn()} />
              </div>
            </main>
          </div>
        )
      )
      await settle(container)
      expectNoHorizontalOverflow(container.querySelector('.ob-main')!)
      const primary = screen.getByRole('button', { name: 'Открыть чат' })
      const back = screen.getByRole('button', { name: 'Назад' })
      const rows = within(screen.getByRole('group')).getAllByRole('button')
      const lastRow = rows[rows.length - 1]!
      const box = primary.getBoundingClientRect()
      expect(box.bottom).toBeLessThanOrEqual(800)
      expect(box.top - lastRow.getBoundingClientRect().bottom).toBeLessThan(80)
      expect(back.getBoundingClientRect().right).toBeLessThan(box.left)
      expect(back.getBoundingClientRect().bottom).toBeGreaterThan(box.top)
      expect(screen.queryByRole('button', { name: /встроенн/i })).toBeNull()
    } finally {
      refresh.mockRestore()
    }
  }
)
