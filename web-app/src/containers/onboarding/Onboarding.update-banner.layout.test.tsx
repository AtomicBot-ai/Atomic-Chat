import '@/test/telemetry-ready'
import { fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Onboarding } from '@/containers/onboarding/Onboarding'
import { UpdateBanner } from '@/containers/UpdateBanner'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { setTheme, settle, withTranslations } from '@/test/layout'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/' } } }),
  Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
}))

vi.mock('posthog-js', () => ({
  default: { capture: vi.fn() },
}))

vi.mock('@/containers/onboarding/steps/ModelStep', () => ({
  ModelStep: ({ onAdvanced }: { onAdvanced: () => void }) => (
    <button onClick={onAdvanced}>Choose model</button>
  ),
}))

const hub = vi.hoisted(() => ({ delay: null as Promise<void> | null }))
vi.mock('@/routes/hub/index', () => ({
  EmbeddedHub: () => {
    if (hub.delay) throw hub.delay
    return <div data-testid="hub-grid" className="grid h-svh" />
  },
}))

vi.mock('@/containers/onboarding/DownloadStrip', () => ({
  DownloadStrip: () => null,
}))

describe('onboarding layout', () => {
  beforeEach(() => {
    localStorage.clear()
    useOnboardingStore.getState().reset()
  })

  it('keeps Simple painted until the Hub can replace it in dark mode', async () => {
    await page.viewport(1280, 800)
    setTheme('dark')
    let release!: () => void
    hub.delay = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      render(withTranslations(<Onboarding />))
      const simple = await screen.findByText('Choose model')
      await settle(document.body)
      const shell = screen.getByTestId('onboarding')
      fireEvent.click(simple)
      await settle(document.body)
      expect(simple.getBoundingClientRect().height).toBeGreaterThan(0)
      expect(screen.queryByRole('status')).toBeNull()
      hub.delay = null
      release()
      const grid = await screen.findByTestId('hub-grid')
      expect(grid.getBoundingClientRect().height).toBeGreaterThan(0)
      expect(getComputedStyle(grid.closest('.ob-hub')!).backgroundColor).toBe(
        getComputedStyle(shell).backgroundColor
      )
      fireEvent.click(screen.getByText('Back to simple setup'))
      const panel = simple.closest('.ob-simple')!
      expect(getComputedStyle(panel).animationName).toBe('none')
      fireEvent.click(simple)
      expect(await screen.findByTestId('hub-grid')).toBe(grid)
      expect(grid.getBoundingClientRect().height).toBeGreaterThan(0)
    } finally {
      hub.delay = null
      release()
      setTheme('light')
    }
  })

  it('places Advanced directly below a single navigation row and fits the Hub in the remaining height', async () => {
    await page.viewport(1280, 800)
    render(
      withTranslations(
        <div
          className="app-shell [--window-titlebar-height:48px]"
          data-onboarding="true"
        >
          <Onboarding />
        </div>
      )
    )
    fireEvent.click(await screen.findByText('Choose model'))
    const grid = await screen.findByTestId('hub-grid')
    await settle(document.body)
    const nav = screen.getByTestId('onboarding-skip').closest('header')!
    expect(nav.getBoundingClientRect().top).toBe(0)
    expect(nav.getBoundingClientRect().height).toBe(48)
    expect(grid.getBoundingClientRect().top).toBe(48)
    expect(grid.getBoundingClientRect().bottom).toBe(window.innerHeight)
  })

  it('paints the update banner above the setup actions and below dialogs', async () => {
    await page.viewport(1280, 800)

    const app = (dialogOpen: boolean) =>
      withTranslations(
        <div className="flex h-screen w-screen overflow-hidden">
          <Onboarding />
          <UpdateBanner
            title="New Atomic Chat version"
            fromVersion="2.0.40"
            toVersion="2.0.41"
            remindLaterLabel="Remind me later"
            onRemindLater={vi.fn()}
            updateLabel="Update"
            onUpdate={vi.fn()}
            dismissLabel="Dismiss"
            onDismiss={vi.fn()}
            collapseLabel="Collapse"
            testId="app-update-banner"
          />
          <Dialog open={dialogOpen}>
            <DialogContent>
              <DialogTitle>Confirmation</DialogTitle>
            </DialogContent>
          </Dialog>
        </div>
      )

    const { rerender } = render(app(false))
    const shell = await screen.findByTestId('onboarding')
    const banner = await screen.findByTestId('app-update-banner')
    const skip = screen.getByRole('button', { name: /Skip setup/ })
    const primary = screen.getByRole('button', { name: /Choose model/ })
    await settle(document.body)

    // The flow covers the whole window at z-30; the banner sits in the corner
    // column, fixed at z-40.
    expect(getComputedStyle(shell).zIndex).toBe('30')
    const corner = banner.closest<HTMLElement>('[data-corner-stack]')
    expect(corner).not.toBeNull()
    expect(getComputedStyle(corner!).zIndex).toBe('40')

    const bannerBounds = banner.getBoundingClientRect()
    const x = bannerBounds.left + bannerBounds.width / 2
    const y = bannerBounds.top + bannerBounds.height / 2

    // Each of the flow's own actions, moved under the banner, stays inside
    // the shell's layer: present at the point, painted beneath the banner.
    for (const action of [skip, primary]) {
      Object.assign(action.style, {
        position: 'fixed',
        left: `${bannerBounds.left}px`,
        top: `${bannerBounds.top}px`,
        width: `${bannerBounds.width}px`,
        height: `${bannerBounds.height}px`,
      })

      expect(shell.contains(action)).toBe(true)
      expect(
        document
          .elementsFromPoint(x, y)
          .some((element) => element === action || action.contains(element))
      ).toBe(true)
      expect(banner.contains(document.elementFromPoint(x, y))).toBe(true)

      action.removeAttribute('style')
    }

    rerender(app(true))
    await screen.findByRole('dialog', { name: 'Confirmation' })
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]'
    )
    expect(overlay).not.toBeNull()
    expect(getComputedStyle(overlay!).zIndex).toBe('50')
    expect(document.elementFromPoint(x, y)).toBe(overlay)
  })
})
