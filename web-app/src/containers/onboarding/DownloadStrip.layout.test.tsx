import { act, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'

import { useOnboardingStore } from '@/stores/onboarding-store'
import {
  expectNoHorizontalOverflow,
  expectOneLine,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { DownloadStrip } from './DownloadStrip'
import './onboarding.css'

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({}),
  getServiceHub: () => ({}),
  isServiceHubInitialized: () => true,
  initializeServiceHubStore: vi.fn(),
}))

it.each([
  [1024, '20px', 'dark'],
  [1280, '13px', 'light'],
] as const)(
  'keeps the first-run heading still when a download fails at %ipx, %s in %s mode',
  async (width, font, theme) => {
    await page.viewport(width, 800)
    setTheme(theme)
    setFontSize(font)
    const run = useOnboardingStore.getState()
    const taskId = 'Qwen-Local-GGUF-Long-Context-Instruction-Tuned-Q4_K_M'
    const total = 27.5 * 1024 ** 3
    run.reset()
    run.enqueue({
      key: 'chat',
      kind: 'chat',
      taskId,
      title: taskId.repeat(3),
      phase: 'running',
      stoppedAt: { taskId, total, current: 0.41 * total, progress: 0.41 },
    })
    const { container } = render(
      withTranslations(
        <div className="ob-shell">
          <main className="ob-main">
            <DownloadStrip />
            <h1>Choose an engine</h1>
          </main>
        </div>
      )
    )
    await settle(container)
    const heading = screen.getByRole('heading')
    const top = heading.getBoundingClientRect().top
    act(() => run.setJobPhase('chat', 'failed'))
    await settle(container)
    expectNoHorizontalOverflow(screen.getByRole('main'))
    expectOneLine(screen.getByText('41%'))
    expect(screen.getByRole('button', { name: 'Retry download' })).toBeVisible()
    expect(heading.getBoundingClientRect().top).toBeCloseTo(top, 0)
  }
)
