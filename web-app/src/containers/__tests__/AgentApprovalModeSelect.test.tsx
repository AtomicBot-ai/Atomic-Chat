import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  AgentApprovalModeSelect,
  type ApprovalMenuToggle,
} from '@/containers/AgentApprovalModeSelect'
import type { AgentApprovalMode } from '@/hooks/useAgentMode'
import chat from '@/locales/en/chat.json'

// The confirm dialog is sm:max-w-xl, which leaves 526 px per line of text
// after the padding. Two lines of 14 px Inter hold about 150 characters; at
// the "Large" font setting (15.75 px) about 135, measured with the app's
// Inter: the current body, 132 characters, is 940 px of the 1052 px two
// lines give, with the longest word (90 px) still fitting on either line.
const BODY_BUDGET = 135

// Pin the English labels and warning shown by the composer.
const COPY = {
  menuTitle: 'How should tool calls be approved?',
  manualSelectedLabel: 'Manual',
  manualLabel: 'Manual',
  manualDescription:
    'Always ask before tool calls edit files or use the internet',
  skipSelectedLabel: 'Auto',
  skipLabel: 'Auto',
  skipDescription: chat.agentApprovals.skipDescription,
  skipConfirmTitle: 'Enable Auto?',
  skipConfirmBody:
    'Tools can modify or delete files, run commands, and use the internet without asking. New chats inherit this setting.',
  skipConfirmCancel: 'Cancel',
  skipConfirmAccept: 'I understand',
}

/** The composer: holds the mode and re-renders the trigger with it. */
function Harness({
  initial = 'manual',
  onChange,
  compact,
  toggles,
}: {
  initial?: AgentApprovalMode
  onChange: (mode: AgentApprovalMode) => void
  compact?: boolean
  toggles?: ApprovalMenuToggle[]
}) {
  const [mode, setMode] = useState<AgentApprovalMode>(initial)
  return (
    <AgentApprovalModeSelect
      mode={mode}
      compact={compact}
      toggles={toggles}
      onChange={(next) => {
        onChange(next)
        setMode(next)
      }}
      {...COPY}
    />
  )
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Manual' }))
  expect(screen.getByText(COPY.menuTitle)).toBeInTheDocument()
}

const pickAuto = async (user: ReturnType<typeof userEvent.setup>) => {
  await openMenu(user)
  await user.click(screen.getByRole('menuitem', { name: /Auto/ }))
}

describe('AgentApprovalModeSelect', () => {
  it('uses the same mode names in the menu and trigger in every language', async () => {
    const [ja, ru, fr] = await Promise.all([
      import('@/locales/ja/chat.json'),
      import('@/locales/ru/chat.json'),
      import('@/locales/fr/chat.json'),
    ])
    for (const [copy, manual, auto] of [
      [chat.agentApprovals, 'Manual', 'Auto'],
      [ja.agentApprovals, '手動', '自動'],
      [ru.agentApprovals, 'Вручную', 'Авто'],
      [fr.agentApprovals, 'Manuel', 'Auto'],
    ] as const) {
      expect(copy).toMatchObject({
        manual,
        manualSelected: manual,
        skip: auto,
        skipSelected: auto,
      })
    }
  })

  it('does not ask for confirmation when Auto is already selected', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial="skip" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Auto' }))
    await user.click(screen.getByRole('menuitem', { name: /Auto/ }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('names the mode in the compact composer too', () => {
    render(<Harness compact onChange={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Manual' })
    expect(trigger).toHaveTextContent('Manual')
  })

  it('puts the switches under the modes, each flipped by a pick', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(
      <Harness
        onChange={vi.fn()}
        toggles={[
          {
            id: 'agent-mode',
            label: 'Agent mode',
            description: 'Lets the model work through several steps',
            icon: <span data-testid="toggle-icon" />,
            checked: true,
            onCheckedChange,
            testId: 'agent-mode-toggle',
          },
        ]}
      />
    )

    await openMenu(user)

    const toggle = screen.getByRole('menuitemcheckbox', {
      name: /Agent mode/,
    })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(toggle).toHaveAttribute('data-testid', 'agent-mode-toggle')
    expect(toggle).toHaveTextContent(
      'Lets the model work through several steps'
    )
    // Below the two modes, set apart from them.
    expect(screen.getAllByRole('menuitem')).toHaveLength(2)
    expect(screen.getByRole('separator')).toBeInTheDocument()
    expect(
      screen
        .getByRole('menuitem', { name: /Auto/ })
        .compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    await user.click(toggle)
    expect(onCheckedChange).toHaveBeenCalledWith(false)
  })

  it('draws no separator when there is nothing to switch', async () => {
    const user = userEvent.setup()
    render(<Harness onChange={vi.fn()} />)

    await openMenu(user)

    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitemcheckbox')).not.toBeInTheDocument()
  })

  it('describes both modes in the menu', async () => {
    const user = userEvent.setup()
    render(<Harness onChange={vi.fn()} />)

    await openMenu(user)

    expect(screen.getByRole('menuitem', { name: /Manual/ })).toHaveTextContent(
      COPY.manualDescription
    )
    expect(screen.getByRole('menuitem', { name: /Auto/ })).toHaveTextContent(
      'Runs every tool call without asking, including access to files and the internet.'
    )
    expect(chat.agentApprovals.skipDescription).toBe(
      'Runs every tool call without asking, including access to files and the internet.'
    )
    expect(screen.queryByText(/sandbox/i)).not.toBeInTheDocument()
  })

  it('asks before enabling Auto instead of switching at once', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await pickAuto(user)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(COPY.skipConfirmTitle)
    expect(dialog).toHaveTextContent(COPY.skipConfirmBody)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'I understand' })
    ).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    // The trigger still says the old mode: nothing changed yet. (The modal
    // hides the rest of the page from the accessibility tree while open.)
    expect(
      screen.getByRole('button', { name: 'Manual', hidden: true })
    ).toBeInTheDocument()
  })

  it('switches to Auto once the user says they understand', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await pickAuto(user)
    await user.click(screen.getByRole('button', { name: 'I understand' }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('skip')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
  })

  it('keeps the mode when the user cancels', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await pickAuto(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Manual' })).toBeInTheDocument()
  })

  it('keeps the mode when the user presses Escape', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await pickAuto(user)
    await user.keyboard('{Escape}')

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Manual' })).toBeInTheDocument()
  })

  it('asks again the next time Auto is picked', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await pickAuto(user)
    await user.click(screen.getByRole('button', { name: 'I understand' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    // Back to Manual, then Auto once more.
    await user.click(screen.getByRole('button', { name: 'Auto' }))
    await user.click(screen.getByRole('menuitem', { name: /Manual/ }))
    expect(onChange).toHaveBeenLastCalledWith('manual')
    await pickAuto(user)

    expect(screen.getByRole('dialog')).toHaveTextContent(COPY.skipConfirmTitle)
    expect(onChange).not.toHaveBeenCalledWith('skip', expect.anything())
    expect(onChange.mock.calls.filter(([m]) => m === 'skip')).toHaveLength(1)
  })

  it('switches to Manual without asking', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial="skip" onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: 'Auto' }))
    await user.click(screen.getByRole('menuitem', { name: /Manual/ }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('manual')
    expect(screen.getByRole('button', { name: 'Manual' })).toBeInTheDocument()
  })

  it('centres the mode icon and the checkmark on each row', async () => {
    const user = userEvent.setup()
    render(<Harness onChange={vi.fn()} />)

    await openMenu(user)

    const rows = screen.getAllByRole('menuitem')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      // The row centres the icon and the checkmark on the whole title +
      // description block. Pinned to the first line, they sat at the top of
      // the three-line Auto row and read as "flown up".
      expect(row).toHaveClass('items-center')
      expect(row).not.toHaveClass('items-start')
      const icons = Array.from(row.children).filter(child => child.localName === 'svg')
      expect(icons).toHaveLength(2) // the mode icon and the checkmark
      for (const icon of icons) expect(icon).not.toHaveClass('mt-0.5')
    }
  })

  it('shows the Auto warning in a wider dialog that holds it in two lines', async () => {
    const user = userEvent.setup()
    render(<Harness onChange={vi.fn()} />)

    await pickAuto(user)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('sm:max-w-xl', 'lg:max-w-xl', 'xl:max-w-xl')
    expect(dialog).not.toHaveClass('sm:max-w-md', 'lg:max-w-md', 'xl:max-w-md')

    // The shipped words are the pinned ones, they render, and they still
    // carry the whole warning within the two-line budget.
    const body = chat.agentApprovals.skipConfirmBody
    expect(body).toBe(COPY.skipConfirmBody)
    expect(dialog).toHaveTextContent(body)
    expect(body).toMatch(/modify or delete files/)
    expect(body).toMatch(/run commands/)
    expect(body).toMatch(/use the internet/)
    expect(body).toMatch(/New chats inherit this setting/)
    expect(body.length).toBeLessThanOrEqual(BODY_BUDGET)
  })
})
