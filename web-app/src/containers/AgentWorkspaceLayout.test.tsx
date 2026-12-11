import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { forwardRef, useImperativeHandle, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { seedServiceHub } from '@/test/service-hub'
import { PlanCard } from './PlanCard'
import { AgentWorkspaceLayout } from './AgentWorkspaceLayout'
import { useArtifactStore } from '@/stores/artifact-store'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useHeaderOverlay } from '@/stores/header-overlay-store'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'

const media = vi.hoisted(() => ({ desktop: true }))
const panelLayouts = vi.hoisted(() => ({ values: [] as number[][] }))
const agentWorkspace = {
  primaryRoot: {
    id: 'primary',
    path: '/workspace',
    name: 'workspace',
    canEdit: true,
  },
  externalRoots: [],
}
const onAddExternal = vi.fn()

vi.mock('@/hooks/useMediaQuery', () => ({
  useDesktopScreen: () => media.desktop,
}))

vi.mock('@/services/agent/tauri', () => ({
  listAgentWorkspace: vi.fn(async () => []),
  readAgentWorkspaceText: vi.fn(async () => ({
    content: 'Workspace notes',
    truncated: false,
  })),
}))

vi.mock('react-resizable-panels', () => ({
  PanelGroup: forwardRef(({ children }: { children: ReactNode }, ref) => {
    useImperativeHandle(ref, () => ({
      getId: () => 'agent-workspace',
      getLayout: () => panelLayouts.values.at(-1) ?? [],
      setLayout: (layout: number[]) => panelLayouts.values.push(layout),
    }))
    return <>{children}</>
  }),
  Panel: ({
    children,
    id,
    defaultSize,
    minSize,
    onCollapse,
  }: {
    children: ReactNode
    id: string
    defaultSize: number
    minSize?: number
    onCollapse?: () => void
  }) => (
    <div
      data-testid={`panel-${id}`}
      data-default-size={defaultSize}
      data-min-size={minSize}
    >
      {children}
      {onCollapse && (
        <button type="button" onClick={onCollapse}>
          Collapse {id}
        </button>
      )}
    </div>
  ),
  PanelResizeHandle: ({
    onDragging,
  }: {
    onDragging?: (dragging: boolean) => void
  }) =>
    onDragging ? (
      <button type="button" onClick={() => onDragging(false)}>
        Finish right resize
      </button>
    ) : (
      <div />
    ),
}))

vi.mock('./AgentWorkspaceFiles', () => ({
  AgentWorkspaceFiles: ({ onClose }: { onClose: () => void }) => (
    <div>
      Files
      <button type="button" onClick={onClose}>
        Close files sidebar
      </button>
    </div>
  ),
}))

vi.mock('./RunSettingsPanel', () => ({
  RunSettingsPanel: ({ onClose }: { onClose: () => void }) => (
    <div>
      Run settings
      <button type="button" onClick={onClose}>
        Close run settings
      </button>
    </div>
  ),
}))

vi.mock('./ArtifactPanel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ArtifactPanel')>()),
  ArtifactPanel: () => <div>Artifact panel</div>,
}))

describe('AgentWorkspaceLayout', () => {
  beforeEach(() => {
    seedServiceHub()
    media.desktop = true
    panelLayouts.values = []
    useArtifactStore.getState().close()
    useWorkspacePreviewStore.getState().reset()
    useHeaderOverlay.getState().setRightOverlayButtons(0)
    useRunSettingsPanel.getState().close()
  })

  it.each([true, false])(
    'returns a plan to its card when its preview closes (docked: %s)',
    async (desktop) => {
      media.desktop = desktop
      render(
        <AgentWorkspaceLayout
          threadId="task"
          workspace={agentWorkspace}
          onAddExternal={onAddExternal}
          refreshKey={0}
          isGenerating
        >
          <PlanCard
            id="plan:task:1"
            markdown={'# Inspect parser\n\n- Read input'}
          />
        </AgentWorkspaceLayout>
      )
      fireEvent.click(screen.getByRole('button', { name: 'chat:pi.openPlan' }))
      const heading = await screen.findByRole('heading', {
        name: 'Inspect parser',
      })
      expect(
        heading.closest('section[aria-label="chat:pi.planMode"]')
      ).toBeNull()
      const close = desktop
        ? screen.getAllByRole('button', { name: 'chat:pi.returnPlan' }).at(-1)!
        : screen.getByRole('button', { name: 'Close' })
      fireEvent.click(close)
      await waitFor(() =>
        expect(useWorkspacePreviewStore.getState().activeTabId).toBeNull()
      )
      expect(
        await screen.findByRole('button', { name: 'chat:pi.openPlan' })
      ).toBeVisible()
      expect(
        screen.getByRole('region', { name: 'chat:pi.planMode' })
      ).toHaveTextContent('Inspect parser')
    }
  )

  it.each([true, false])(
    'opens and closes run settings for pi on a desktop window (docked: %s)',
    async (desktop) => {
      media.desktop = desktop
      render(
        <AgentWorkspaceLayout
          threadId="task"
          piAgent
          workspace={agentWorkspace}
          onAddExternal={onAddExternal}
          refreshKey={0}
        >
          <div>Task</div>
        </AgentWorkspaceLayout>
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'chat:runSettings.open' })
      )
      expect(await screen.findByText('Run settings')).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: 'Close run settings' })
      )
      await waitFor(() =>
        expect(screen.queryByText('Run settings')).not.toBeInTheDocument()
      )
    }
  )

  it('offers only run settings for a chat', async () => {
    render(
      <AgentWorkspaceLayout
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    // A plain chat: run settings only, and the header clears one button.
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Open files sidebar' })
    ).not.toBeInTheDocument()
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(1)
    })
  })

  it('tells the header how many corner buttons hang over it', async () => {
    const { unmount } = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    // Sidebar closed: both floating buttons land on the header's corner.
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(2)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeInTheDocument()
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(0)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Close files sidebar' }))
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(2)
    })

    // A preview panel takes that edge instead, so the buttons no longer land
    // on the header.
    act(() => {
      useArtifactStore.getState().open('source', '<h1>Artifact</h1>')
    })
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(0)
    })

    unmount()
    expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(0)
  })

  it('uses the workspace layout on desktop and falls back on narrow screens', async () => {
    const desktopLayout = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="agent"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Agent chat</div>
      </AgentWorkspaceLayout>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeInTheDocument()
    expect(screen.getByTestId('panel-agent-preview')).toBeInTheDocument()
    expect(screen.queryByText('Artifact panel')).not.toBeInTheDocument()
    expect(screen.getByText('Agent chat').parentElement).toHaveClass(
      'flex',
      'h-full'
    )
    desktopLayout.unmount()

    media.desktop = false
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="narrow"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Narrow Agent chat</div>
      </AgentWorkspaceLayout>
    )
    expect(screen.queryByText('Files')).not.toBeInTheDocument()
    expect(screen.getByText('Artifact panel')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeVisible()
    act(() => {
      useWorkspacePreviewStore.getState().openFile({
        rootId: 'primary',
        rootPath: '/workspace',
        relativePath: 'notes.txt',
      })
    })
    expect(await screen.findByRole('dialog')).toHaveAccessibleName('notes.txt')
    expect(await screen.findByText('Workspace notes')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // F-03: a chat opened in a new window starts at 1000px, below the workspace
  // layout, and its run settings could not be reached at all.
  it('offers run settings in a window narrower than the workspace layout', async () => {
    media.desktop = false
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="detached"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Detached chat</div>
      </AgentWorkspaceLayout>
    )
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(2)
    })

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )

    expect(await screen.findByText('Run settings')).toBeInTheDocument()
    expect(useRunSettingsPanel.getState().isOpen).toBe(true)
    expect(screen.getByText('Detached chat')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close run settings' }))
    await waitFor(() => {
      expect(screen.queryByText('Run settings')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
  })

  it('projects an opened HTML artifact into the shared preview tabs', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    act(() => {
      useArtifactStore.getState().open('source', '<h1>Artifact</h1>')
    })

    await waitFor(() => {
      expect(useWorkspacePreviewStore.getState().tabs).toEqual([
        { id: 'artifact', kind: 'artifact', name: 'HTML' },
      ])
    })
  })

  it('holds the preview until generation finishes', async () => {
    const { container } = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
        isGenerating
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    act(() => {
      useArtifactStore.getState().open('source', '<h1>Artifact</h1>')
    })

    expect(
      await screen.findByText('chat:workspacePreview.generating')
    ).toBeInTheDocument()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('opens and closes the files sidebar on demand', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    expect(screen.queryByText('Files')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close files sidebar' }))
    await waitFor(() => {
      expect(screen.queryByText('Files')).not.toBeInTheDocument()
    })
  })

  it('turns a drag-collapse into the closed state and restores the corner toggle', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeInTheDocument()
    expect(screen.getByTestId('panel-agent-sidebar')).toHaveAttribute(
      'data-min-size',
      '16'
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse agent-sidebar' })
    )

    await waitFor(() => expect(screen.queryByText('Files')).toBeNull())
    expect(
      screen.getByRole('button', { name: 'Open files sidebar' })
    ).toBeInTheDocument()
  })

  it('keeps the files sidebar closed when the workspace gains an entry', async () => {
    const { rerender } = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    await waitFor(() => {
      expect(screen.queryByText('Files')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Open files sidebar' })
      ).toBeInTheDocument()
    })

    rerender(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={1}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    expect(
      await screen.findByRole('button', { name: 'Open files sidebar' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Files')).not.toBeInTheDocument()
  })

  it('starts an Agent workspace at full chat width', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="home"
        workspace={{ externalRoots: [] }}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Agent home</div>
      </AgentWorkspaceLayout>
    )

    await waitFor(() => {
      expect(screen.queryByText('Files')).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('panel-agent-chat')).toHaveAttribute(
      'data-default-size',
      '100'
    )
    expect(screen.getByTestId('panel-agent-sidebar')).toHaveAttribute(
      'data-default-size',
      '0'
    )
  })

  it('keeps the files sidebar closed when an external folder is connected', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="home"
        workspace={{
          externalRoots: [
            {
              rootId: 'external',
              path: '/external',
              name: 'external',
              canEdit: true,
            },
          ],
        }}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Agent home</div>
      </AgentWorkspaceLayout>
    )

    expect(
      await screen.findByRole('button', { name: 'Open files sidebar' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Files')).not.toBeInTheDocument()
  })

  it('opens the files sidebar when a folder is attached mid-session', async () => {
    const { rerender } = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    // Run settings hold the right column until the folder lands.
    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()

    rerender(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={{
          ...agentWorkspace,
          externalRoots: [
            {
              rootId: 'external',
              path: '/external',
              name: 'external',
              canEdit: true,
            },
          ],
        }}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    // The run settings node lingers while its exit animation runs, so the
    // store is what says the slot changed hands.
    expect(await screen.findByText('Files')).toBeInTheDocument()
    expect(useRunSettingsPanel.getState().isOpen).toBe(false)
  })

  it('opens preview space without changing the files panel width', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open files sidebar' }))
    expect(await screen.findByText('Files')).toBeInTheDocument()

    act(() => {
      useWorkspacePreviewStore.getState().openFile({
        rootId: 'primary',
        rootPath: '/workspace',
        relativePath: 'poem.txt',
      })
    })

    await waitFor(() => {
      expect(panelLayouts.values.at(-1)).toEqual([52, 24, 24])
    })
  })

  it('offers only the run settings toggle when files are disabled', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="home"
        workspace={{ externalRoots: [] }}
        onAddExternal={onAddExternal}
        refreshKey={0}
        filesEnabled={false}
      >
        <div>Home</div>
      </AgentWorkspaceLayout>
    )

    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Open files sidebar' })
    ).not.toBeInTheDocument()
    await waitFor(() => {
      expect(useHeaderOverlay.getState().rightOverlayButtons).toBe(1)
    })
  })

  it('opens and closes the run settings, hiding the corner buttons meanwhile', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    expect(screen.queryByText('Run settings')).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'chat:runSettings.open' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Open files sidebar' })
    ).not.toBeInTheDocument()
    await waitFor(() => {
      expect(panelLayouts.values.at(-1)).toEqual([76, 0, 24])
    })

    fireEvent.click(screen.getByRole('button', { name: 'Close run settings' }))
    await waitFor(() => {
      expect(screen.queryByText('Run settings')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
  })

  it('snaps the right panel closed when a drag ends at its minimum width', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()
    panelLayouts.values.push([80, 0, 20])
    fireEvent.click(screen.getByRole('button', { name: 'Finish right resize' }))

    await waitFor(() =>
      expect(screen.queryByText('Run settings')).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
  })

  it('lets files and run settings take turns in the right column', async () => {
    render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()

    // Closing the settings brings the corner buttons back; opening files from
    // there is the only route to the files panel, and it takes the column.
    fireEvent.click(screen.getByRole('button', { name: 'Close run settings' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open files sidebar' })
    )
    expect(await screen.findByText('Files')).toBeInTheDocument()
    // The settings panel may still be sliding out; it must end up gone.
    await waitFor(() => {
      expect(screen.queryByText('Run settings')).not.toBeInTheDocument()
    })
    expect(useRunSettingsPanel.getState().isOpen).toBe(false)
  })

  it('keeps run settings open across a thread switch while files reset', async () => {
    const { rerender } = render(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread-a"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()

    rerender(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread-b"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )
    expect(await screen.findByText('Run settings')).toBeInTheDocument()

    // Files, on the other hand, close on a thread switch and hand the column
    // back to the settings that were left open.
    fireEvent.click(screen.getByRole('button', { name: 'Close run settings' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open files sidebar' })
    )
    expect(await screen.findByText('Files')).toBeInTheDocument()
    rerender(
      <AgentWorkspaceLayout
        piAgent
        threadId="thread-c"
        workspace={agentWorkspace}
        onAddExternal={onAddExternal}
        refreshKey={0}
      >
        <div>Chat</div>
      </AgentWorkspaceLayout>
    )
    await waitFor(() => {
      expect(screen.queryByText('Files')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.open' })
    ).toBeInTheDocument()
  })
})
