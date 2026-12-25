import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { seedServiceHub } from '@/test/service-hub'
import { collectChatResources } from '@/lib/chat-results'
import { copyToClipboard } from '@/lib/clipboard'
import { ChatResultsPanel } from './ChatResultsPanel'

vi.mock('@/lib/clipboard', () => ({ copyToClipboard: vi.fn(async () => true) }))

it('opens links on request and copies or saves only the selected snippet', async () => {
  const save = vi.fn(async () => null)
  const open = vi.fn(async () => {})
  seedServiceHub({
    dialog: { open: vi.fn(), save },
    opener: { open, openPath: vi.fn(), revealItemInDir: vi.fn() },
  })
  const resources = collectChatResources([
    {
      id: 'a',
      role: 'assistant',
      parts: [
        {
          type: 'text',
          text: '```js title="src/index.js"\nconst x = 1\n```\n[Report](https://example.org/report.pdf)',
        },
      ],
    },
  ])
  render(<ChatResultsPanel resources={resources} onClose={vi.fn()} />)
  expect(open).not.toHaveBeenCalled()
  expect(screen.getByText('https://example.org/report.pdf')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'chat:results.openLink' }))
  expect(open).toHaveBeenCalledWith('https://example.org/report.pdf')
  fireEvent.click(screen.getByRole('button', { name: /index.js/ }))
  fireEvent.click(screen.getByRole('button', { name: 'common:copy' }))
  await waitFor(() =>
    expect(copyToClipboard).toHaveBeenCalledWith('const x = 1')
  )
  fireEvent.click(screen.getByRole('button', { name: 'chat:results.download' }))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ defaultPath: 'index.js' })
  )
})
