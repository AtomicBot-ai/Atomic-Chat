import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { seedServiceHub } from '@/test/service-hub'
import { AgentWorkspacePreview } from './AgentWorkspacePreview'
import { PlanCard } from './PlanCard'
import { PlanReviewProvider } from './PlanReview'

it('resumes a draft, saves, skips and reopens without executing or changing the proposal', async () => {
  seedServiceHub()
  useWorkspacePreviewStore.getState().clearViews()
  useAgentMode.setState({ planReviews: {} })
  const execute = vi.fn()
  const id = 'plan:task:1'
  const original = '# Original\n\nFirst version.'
  const edited = '# Reviewed\n\nUse the new target.'
  const renderPlan = (activeId: string) => (
    <PlanReviewProvider
      threadId="task"
      activeId={activeId}
      locked={false}
      hasInput={false}
      execute={execute}
    >
      <PlanCard id={id} markdown={original} />
      <AgentWorkspacePreview />
    </PlanReviewProvider>
  )
  const { rerender } = render(renderPlan(id))
  const click = (key: string) =>
    fireEvent.click(screen.getByRole('button', { name: 'chat:pi.' + key }))
  click('editPlan')
  const editor = screen.getByRole('textbox')
  expect(editor).toHaveValue(original)
  fireEvent.change(editor, { target: { value: '   ' } })
  expect(
    screen.getByRole('button', { name: 'chat:pi.saveChanges' })
  ).toBeDisabled()
  fireEvent.change(editor, { target: { value: edited } })
  fireEvent.click(
    screen.getAllByRole('button', { name: 'chat:pi.returnPlan' })[0]
  )
  expect(
    screen.queryByRole('button', { name: 'chat:pi.executePlan' })
  ).toBeNull()
  click('continueEditing')
  expect(screen.getByRole('textbox')).toHaveValue(edited)
  click('saveChanges')
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: 'Reviewed' })).toBeVisible()
  )
  fireEvent.click(screen.getByRole('button', { name: 'common:skip' }))
  expect(
    screen.queryByRole('button', { name: 'chat:pi.executePlan' })
  ).toBeNull()
  fireEvent.click(
    screen.getAllByRole('button', { name: 'chat:pi.returnPlan' })[0]
  )
  click('reviewAgain')
  click('openPlan')
  click('editPlan')
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Discard this' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'common:cancel' }))
  expect(execute).not.toHaveBeenCalled()
  click('executePlan')
  expect(execute).toHaveBeenCalledExactlyOnceWith(edited)
  rerender(renderPlan('plan:task:2'))
  expect(
    screen.queryByRole('button', { name: 'chat:pi.executePlan' })
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'chat:pi.editPlan' })).toBeNull()
})

it('warns only about files confirmed in the current workspace before execution', async () => {
  const stat = vi
    .spyOn(await import('@/services/agent/tauri'), 'statAgentWorkspaceFile')
    .mockResolvedValueOnce({
      path: 'report.md',
      absolutePath: '/work/report.md',
      size: 15,
      extension: 'md',
    })
    .mockRejectedValueOnce(new Error('missing'))
  const root = { rootId: 'w', path: '/work', name: 'work', canEdit: true }
  useAgentMode.getState().setPrimaryRoot('other', root)
  const id = 'plan:other:2'
  try {
    render(
      <PlanReviewProvider
        threadId="other"
        activeId={id}
        locked={false}
        hasInput={false}
        execute={vi.fn()}
      >
        <PlanCard
          id={id}
          markdown={
            '# Write files\n\nSave report.md and changes.csv. Ignore ../private.txt'
          }
        />
      </PlanReviewProvider>
    )
    expect(await screen.findByText('chat:pi.existingFiles')).toBeVisible()
    expect(stat).toHaveBeenCalledTimes(2)
    expect(stat).toHaveBeenCalledWith({
      rootId: 'w',
      rootPath: '/work',
      relativePath: 'report.md',
    })
  } finally {
    stat.mockRestore()
    useAgentMode.getState().removeThread('other')
  }
})
