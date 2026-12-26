import { act, render, screen, within } from '@testing-library/react'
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
import { SetupEnginePicker } from './SetupEnginePicker'
import './onboarding.css'

it.each([
  [1024, '20px', 'dark'],
  [1280, '16px', 'light'],
] as const)(
  'shows the ROCm size and built-in alternative before download at %ipx with %s text in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 740)
    setFontSize(font)
    setTheme(theme)
    const { container } = render(
      withTranslations(
        <div className="ob-shell">
          <main className="ob-setup">
            <header className="ob-setup-nav" />
            <div
              className="ob-content ob-simple ob-pick-engine"
              data-visible="true"
            >
              <SetupEnginePicker
                selection={{
                  choice: {
                    provider: 'llamacpp-upstream',
                    source: 'download',
                    modelId: 'qwen',
                    matchIds: ['qwen'],
                    title:
                      'Qwen-Local-GGUF-Long-Context-Instruction-Tuned-Q4_K_M',
                  },
                  engines: [
                    {
                      id: 'llamacpp-upstream',
                      description: 'gpu',
                      install: 'v1/win-rocm-7.14-x64',
                    },
                    { id: 'llamacpp-upstream', description: 'bundled' },
                  ],
                }}
                start={vi.fn()}
              />
            </div>
          </main>
        </div>
      )
    )
    await settle(container)
    expectNoHorizontalOverflow(container.querySelector('.ob-pick-engine')!)
    const size = screen.getByText(/ROCm 7.14 \(~1 GB\)/)
    expect(size.getBoundingClientRect().height).toBeGreaterThan(0)
    const fallback = screen.getByText(i18n.t('onboarding:engine.keepBundled'))
    const download = screen.getByRole('button', {
      name: i18n.t('hub:download'),
    })
    expect(fallback.getBoundingClientRect().bottom).toBeLessThan(
      download.getBoundingClientRect().top
    )
    expect(download.getBoundingClientRect().bottom).toBeLessThanOrEqual(740)
  }
)

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'groups the navigation directly below the engine choices at %ipx with %s text in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setFontSize(font)
    setTheme(theme)
    await i18n.changeLanguage(width === 1024 ? 'ru' : 'en')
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
                <EngineStep finish={vi.fn()} back={vi.fn()} />
              </div>
            </main>
          </div>
        )
      )
      await settle(container)
      expectNoHorizontalOverflow(container.querySelector('.ob-main')!)
      const primary = screen.getByRole('button', {
        name: i18n.t('onboarding:engine.openChat'),
      })
      const back = screen.getByRole('button', {
        name: i18n.t('onboarding:back'),
      })
      const rows = within(screen.getByRole('group')).getAllByRole('button')
      const lastRow = rows[rows.length - 1]!
      const box = primary.getBoundingClientRect()
      expect(box.bottom).toBeLessThanOrEqual(800)
      expect(box.top - lastRow.getBoundingClientRect().bottom).toBeLessThan(80)
      expect(back.getBoundingClientRect().right).toBeLessThan(box.left)
      expect(back.getBoundingClientRect().bottom).toBeGreaterThan(box.top)
      expect(screen.queryByRole('button', { name: /встроенн/i })).toBeNull()
      act(() =>
        useOnboardingStore.setState({
          engineSetup: {
            option: {
              id: 'llamacpp-upstream',
              description: 'gpu',
              install: 'v1/cuda',
              hardware: 'NVIDIA GeForce',
            },
            status: 'running',
          },
        })
      )
      await settle(container)
      expectNoHorizontalOverflow(container.querySelector('.ob-main')!)
      const track = screen.getByRole('progressbar')
      expect(track.getBoundingClientRect().height).toBe(3)
      expect(track.getBoundingClientRect().width).toBeGreaterThan(100)
      const open = screen.getByRole('button', {
        name: i18n.t('onboarding:engine.openApp'),
      })
      const note = screen.getByText(i18n.t('onboarding:engine.background'))
      expect(open.getBoundingClientRect().bottom).toBeLessThanOrEqual(800)
      expect(note.getBoundingClientRect().right).toBeLessThan(
        open.getBoundingClientRect().left
      )
      expect(open.hasAttribute('disabled')).toBe(false)
    } finally {
      act(() => useOnboardingStore.getState().reset())
      refresh.mockRestore()
    }
  }
)
