import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}))

import { useAgentMode } from '@/hooks/useAgentMode'
import { taskDraftKey } from '@/lib/pi/navigation'
import { pickTaskWorkspace } from '@/lib/agent-workspace-actions'
vi.mock('@/lib/agent-workspace-actions', () => ({ pickTaskWorkspace: vi.fn() }))
vi.mock('@/constants/integrations', async (load) => ({
  ...(await load<typeof import('@/constants/integrations')>()),
  currentDesktopPlatform: () => 'macos',
}))

import AddProjectDialog from '../AddProjectDialog'
import { defaultAssistant, useAssistant } from '@/hooks/useAssistant'
import { useChatExecStatus } from '@/hooks/useChatExecStatus'
import { UNSUPPORTED_CHAT_EXEC_STATUS } from '@/services/chat-exec/types'
import { seedServiceHub } from '@/test/service-hub'

const researcher = {
  ...defaultAssistant,
  id: 'researcher',
  name: 'Researcher',
  avatar: undefined,
}

const renderDialog = (props: Partial<Parameters<typeof AddProjectDialog>[0]>) =>
  render(
    <AddProjectDialog
      open
      onOpenChange={vi.fn()}
      editingKey={null}
      onSave={vi.fn()}
      {...props}
    />
  )

beforeEach(() => {
  useAgentMode.setState({ workspaces: {} })
  seedServiceHub({
    projects: { getProjects: vi.fn().mockResolvedValue([]) } as never,
  })
  useChatExecStatus.setState({ status: UNSUPPORTED_CHAT_EXEC_STATUS })
  useAssistant.setState({
    assistants: [defaultAssistant, researcher],
    defaultAssistantId: 'researcher',
  })
})

describe('AddProjectDialog assistant', () => {
  it('starts a new project with the default assistant from Settings', () => {
    renderDialog({})

    expect(screen.getByText('Researcher')).toBeInTheDocument()
    expect(
      screen.queryByText('projects.addProjectDialog.selectAssistant')
    ).not.toBeInTheDocument()
  })

  it('shows the initial of an assistant without an avatar in the picker', () => {
    renderDialog({})

    const trigger = screen.getByText('Researcher').closest('button')!
    expect(
      trigger.querySelector('[data-slot="avatar-fallback"]')
    ).toHaveTextContent(/^R$/)
  })

  it('leaves the choice empty when the default assistant no longer exists', () => {
    useAssistant.setState({ defaultAssistantId: 'deleted' })

    renderDialog({})

    expect(
      screen.getByText('projects.addProjectDialog.selectAssistant')
    ).toBeInTheDocument()
  })

  it("keeps an edited project's own choice, no assistant included", () => {
    renderDialog({
      editingKey: 'p1',
      initialData: { id: 'p1', name: 'P1', updated_at: 0 },
    })

    expect(
      screen.getByText('projects.addProjectDialog.selectAssistant')
    ).toBeInTheDocument()
    expect(screen.queryByText('Researcher')).not.toBeInTheDocument()
  })
})

it('saves the chosen directory under the newly created project id', async () => {
  const root = {
    path: '/repos/project',
    name: 'project',
    rootId: 'root',
    canEdit: true,
  }
  vi.mocked(pickTaskWorkspace).mockResolvedValue(root)
  const onSave = vi.fn().mockResolvedValue('created')
  renderDialog({ onSave })
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Example' },
  })
  const picker = screen.getByRole('button', {
    name: 'common:navigation.workspace',
  })
  expect(picker).toHaveTextContent('chat:agentWorkspace.choose')
  fireEvent.click(picker)
  await screen.findByText(root.path)
  expect(
    useAgentMode.getState().getWorkingDir(taskDraftKey('created'))
  ).toBeUndefined()
  fireEvent.click(
    screen.getByRole('button', {
      name: 'projects.addProjectDialog.createButton',
    })
  )
  await waitFor(() =>
    expect(useAgentMode.getState().getWorkingDir(taskDraftKey('created'))).toBe(
      root.path
    )
  )
})

it('restores the app default only when an edited project is saved', async () => {
  const key = taskDraftKey('existing')
  useAgentMode.getState().setWorkingDir(key, '/repos/existing')
  renderDialog({
    editingKey: 'existing',
    initialData: { id: 'existing', name: 'Example', updated_at: 1 },
  })
  expect(screen.getByText('/repos/existing')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'common:reset' }))
  expect(useAgentMode.getState().getWorkingDir(key)).toBe('/repos/existing')
  fireEvent.click(
    screen.getByRole('button', {
      name: 'projects.addProjectDialog.updateButton',
    })
  )
  await waitFor(() =>
    expect(useAgentMode.getState().getWorkingDir(key)).toBeUndefined()
  )
})
