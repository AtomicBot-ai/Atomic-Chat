import { render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it } from 'vitest'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
} from '@/test/layout'
import ConversationHeader from '@/components/ConversationHeader'
import { useChatMode } from '@/lib/pi/navigation'

for (const width of [1000, 1024, 1280]) {
  for (const font of [DEFAULT_FONT_SIZE, XL_FONT_SIZE]) {
    for (const theme of ['light', 'dark'] as const) {
      it(`reserves the project header for page actions at ${width}px, ${font}, ${theme}`, async () => {
        await page.viewport(width, 800)
        setFontSize(font)
        setTheme(theme)
        render(
          <div style={{ display: 'flex', width: '100%' }}>
            <aside style={{ width: width >= 1052 ? 300 : 60 }} />
            <main className="min-w-0 flex-1" data-testid="page">
              <ConversationHeader mode="chat">
                <h1 className="truncate">Conversations · Assistant de programmation</h1>
              </ConversationHeader>
            </main>
          </div>
        )
        await settle()
        const bounds = screen.getByRole('heading').getBoundingClientRect()
        const pageBounds = screen.getByTestId('page').getBoundingClientRect()
        expect(bounds.left).toBeGreaterThanOrEqual(pageBounds.left)
        expect(bounds.right).toBeLessThanOrEqual(pageBounds.right)
        expect(screen.queryByRole('group')).toBeNull()
        expectNoHorizontalOverflow(screen.getByTestId('page'))
      })
    }
  }
}

it('keeps the previous thread available when switching modes in the rail', () => {
  const { rerender } = render(<ConversationHeader mode="chat" threadId="ideas" />)
  rerender(<ConversationHeader mode="agent" threadId="task" />)
  expect(useChatMode.getState()).toMatchObject({
    mode: 'agent', threadId: 'task', otherThreadId: 'ideas',
  })
  rerender(<ConversationHeader mode="chat" threadId="ideas" />)
  expect(useChatMode.getState()).toMatchObject({
    mode: 'chat', threadId: 'ideas', otherThreadId: 'task',
  })
})

it.each(['chat', 'agent'] as const)(
  'leaves the %s thread header for the title and actions',
  (mode) => {
    render(
      <ConversationHeader mode={mode}>
        <h1>Review</h1>
      </ConversationHeader>
    )
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Review' })).toBeVisible()
  }
)
