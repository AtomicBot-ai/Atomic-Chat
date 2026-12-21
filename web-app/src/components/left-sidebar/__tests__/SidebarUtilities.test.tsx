import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { DownloadStatus } from '../SidebarUtilities'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, ...props }: { to: string }) => <a href={to} {...props} />,
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

afterEach(() =>
  useDownloadStore.setState(useDownloadStore.getInitialState(), true)
)

it('shows only actual transfers and distinguishes queued, known and paused progress', () => {
  const store = useDownloadStore.getState()
  render(<DownloadStatus />)
  expect(screen.queryByRole('link')).toBeNull()
  act(() => store.addLocalDownloadingModel('A'))
  const status = screen.getByRole('link')
  expect(status).toHaveAttribute('href', '/downloads')
  expect(status).toHaveTextContent('1')
  act(() => store.updateProgress('A', 0.5, 'A', 50, 100))
  expect(status).toHaveTextContent('50%')
  act(() => store.addLocalDownloadingModel('B'))
  expect(status).toHaveTextContent('2')
  expect(status).not.toHaveTextContent('%')
  act(() => {
    store.updateProgress('B', 0.1, 'B', 30, 300)
    store.markPausedDownload('B')
  })
  expect(status).toHaveTextContent('20%')
  act(() => store.markPausedDownload('A'))
  expect(status).toHaveTextContent('common:downloadPanel.paused')
  act(() => {
    for (const id of ['A', 'B']) {
      store.removeLocalDownloadingModel(id)
      store.removeDownload(id)
    }
  })
  expect(screen.queryByRole('link')).toBeNull()
})

it('counts shared bytes once and keeps progress available on the collapsed rail', () => {
  const store = useDownloadStore.getState()
  const draft = { key: 'shared', current: 20, total: 40 }
  store.updateProgress('A', 0.5, 'A', 50, 100, draft)
  store.updateProgress('B', 0.3, 'B', 30, 100, draft)
  render(<DownloadStatus iconOnly />)
  const status = screen.getByRole('link')
  expect(status).toHaveAccessibleName('common:downloads (2) · 38%')
  expect(status.textContent).toBe('')
})
