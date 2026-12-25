import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UIMessage } from 'ai'
import { MessageItem } from '../MessageItem'
import { seedServiceHub } from '@/test/service-hub'

const mocks = vi.hoisted(() => ({
  copyToClipboard: vi.fn(async () => true),
}))

vi.mock('@/lib/clipboard', () => ({
  copyToClipboard: mocks.copyToClipboard,
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: (selector: (s: unknown) => unknown) =>
    selector({ selectedModel: { id: 'test-model' } }),
}))

vi.mock('@/hooks/useGeneralSetting', () => ({
  useGeneralSetting: (selector: (s: unknown) => unknown) =>
    selector({ disableReasoning: false }),
}))

const userMessage: UIMessage = {
  id: 'u1',
  role: 'user',
  parts: [{ type: 'text', text: 'question' }],
}

const assistantMessage: UIMessage = {
  id: 'a1',
  role: 'assistant',
  parts: [{ type: 'text', text: 'answer' }],
}

beforeEach(() => {
  mocks.copyToClipboard.mockClear()
  seedServiceHub()
})

/**
 * QA 2.2.23 (AC-14): the icon-only message actions were announced as a bare
 * "button" (copy, regenerate) or "pop up button" (delete). Each now carries the
 * name its tooltip or confirmation already used.
 */
describe('MessageItem action names', () => {
  it('names each action and requires confirmation to delete a user message', async () => {
    const onDelete = vi.fn()
    render(
      <MessageItem
        message={userMessage}
        isFirstMessage
        isLastMessage={false}
        status="ready"
        onEdit={vi.fn()}
        onDelete={onDelete}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'common:copy' }))
    expect(mocks.copyToClipboard).toHaveBeenCalledWith('question')
    expect(
      screen.getByRole('button', { name: 'common:editMessage' })
    ).toBeEnabled()
    const more = screen.getByRole('button', { name: 'chat:moreMessageActions' })
    const requestDeletion = async () => {
      fireEvent.keyDown(more, { key: 'Enter' })
      const remove = await screen.findByRole('menuitem', {
        name: 'common:deleteMessage',
      })
      expect(remove).toHaveAttribute('aria-haspopup', 'dialog')
      fireEvent.click(remove)
      return screen.findByRole('dialog')
    }
    const dialog = await requestDeletion()
    expect(onDelete).not.toHaveBeenCalled()
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'common:cancel' })
    )
    await waitFor(() => expect(more).toHaveFocus())
    expect(onDelete).not.toHaveBeenCalled()
    const reopened = await requestDeletion()
    fireEvent.click(
      within(reopened).getByRole('button', { name: 'common:deleteMessage' })
    )
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('u1')
  })

  it('names copy, delete and regenerate on the last assistant message', async () => {
    const onRegenerate = vi.fn()
    render(
      <MessageItem
        message={assistantMessage}
        isFirstMessage={false}
        isLastMessage
        status="ready"
        onDelete={vi.fn()}
        onRegenerate={onRegenerate}
      />
    )

    const actions = screen.getByTestId('assistant-message-actions')
    expect(
      within(actions).getByRole('button', { name: 'common:copy' })
    ).toBeInTheDocument()
    fireEvent.click(
      within(actions).getByRole('button', { name: 'common:regenerate' })
    )
    expect(onRegenerate).toHaveBeenCalledWith('a1')
    fireEvent.keyDown(
      within(actions).getByRole('button', { name: 'chat:moreMessageActions' }),
      { key: 'Enter' }
    )
    expect(
      await screen.findByRole('menuitem', { name: 'common:deleteMessage' })
    ).toBeVisible()
  })
})
