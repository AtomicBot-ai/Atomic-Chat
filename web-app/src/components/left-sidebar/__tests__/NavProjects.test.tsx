import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useParams } from '@tanstack/react-router'
import { SidebarProvider } from '@/components/ui/sidebar'
import type { ThreadFolder } from '@/services/projects/types'
import { useChatMode } from '@/lib/pi/navigation'
import { useLeftPanel } from '@/hooks/useLeftPanel'
import { NavProjects } from '../NavProjects'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    ...props
  }: {
    children: React.ReactNode
    to: string
    params?: Record<string, string>
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce(
        (href, [key, value]) => href.replace(`$${key}`, value),
        to
      )}
      {...props}
    >
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useParams: vi.fn(),
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const PROJECTS: ThreadFolder[] = [
  { id: 'p-1', name: 'QA Project', updated_at: 1 },
  { id: 'p-2', name: 'Research', updated_at: 2 },
]
let folders: ThreadFolder[] = PROJECTS
let threads: Record<string, unknown> = {}

vi.mock('@/hooks/useThreadManagement', () => ({
  useThreadManagement: () => ({
    folders,
    updateFolder: vi.fn(),
    reorderFolders: vi.fn(),
  }),
}))

vi.mock('@/hooks/useThreads', () => ({
  useThreads: (selector: (state: unknown) => unknown) =>
    selector({ threads, currentThreadId: undefined }),
}))

vi.mock('@/hooks/useSidebarLists', () => ({
  useSidebarLists: (selector: (state: unknown) => unknown) =>
    selector({ collapsed: { projects: false }, toggleGroup: vi.fn() }),
}))

vi.mock('@/containers/ThreadList', () => ({ default: () => null }))
vi.mock('@/containers/dialogs/AddProjectDialog', () => ({
  default: () => null,
}))
vi.mock('@/containers/dialogs/DeleteProjectDialog', () => ({
  DeleteProjectDialog: () => null,
}))
const openPage = (params: Record<string, string>) =>
  vi.mocked(useParams).mockReturnValue(params as never)

const projectRow = (name: string) => screen.getByText(name).closest('a')

const renderProjects = () =>
  render(
    <SidebarProvider>
      <NavProjects onCreate={vi.fn()} />
    </SidebarProvider>
  )

describe('NavProjects', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatMode.getState().select('chat')
    useLeftPanel.setState({ projectExpanded: {} })
    openPage({})
    folders = PROJECTS
    threads = {}
  })

  it.each(['chat', 'agent'] as const)(
    'opens a new %s directly from its project row',
    (mode) => {
      useChatMode.getState().select(mode)
      renderProjects()
      const row = within(screen.getByText('Research').closest('li')!)
      fireEvent.click(row.getByRole('button', { name: mode === 'agent' ? 'chat:pi.new' : 'common:newChat' }))
      expect(screen.queryByRole('menu')).toBeNull()
      expect(navigate).toHaveBeenCalledWith({
        to: '/project/$projectId',
        params: { projectId: 'p-2' },
        search: mode === 'agent' ? { mode, view: 'new' } : { view: 'new' },
      })
    }
  )

  it('keeps project management actions in the overflow menu', async () => {
    renderProjects()
    fireEvent.keyDown(
      screen.getAllByRole('button', { name: 'common:navigation.more' })[0],
      { key: 'ArrowDown' }
    )
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'common:projects.viewProject',
      'common:projects.editProject',
      'common:projects.deleteProject',
    ])
  })

  it('highlights the project whose page is open, like an open chat row', () => {
    openPage({ projectId: 'p-1' })
    renderProjects()

    const open = projectRow('QA Project')
    expect(open).toHaveAttribute('href', '/project/p-1')
    expect(open).toHaveAttribute('data-active', 'true')
    // ThreadList gives an open chat row this same background.
    expect(open).toHaveClass('data-[active=true]:bg-sidebar-foreground/15')
    expect(projectRow('Research')).toHaveAttribute('data-active', 'false')
  })

  it('highlights no project away from a project page', () => {
    openPage({ threadId: 't-1' })
    renderProjects()

    expect(projectRow('QA Project')).toHaveAttribute('data-active', 'false')
    expect(projectRow('Research')).toHaveAttribute('data-active', 'false')
  })

  it('shows Projects as a plain label until there is a project to fold', () => {
    folders = []
    renderProjects()

    expect(screen.getByText('common:projects.title').tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { expanded: true })).toBeNull()
    // "+" still starts the first project.
    expect(
      screen.getByRole('button', { name: 'common:projects.new' })
    ).toBeInTheDocument()
  })

  it.each(['chat', 'agent'] as const)(
    'toggles a %s folder by name or icon without navigating',
    (mode) => {
      useChatMode.getState().select(mode)
      threads = {
        't-1': {
          id: 't-1',
          updated: 3,
          metadata: { kind: mode, project: { id: 'p-2' } },
        },
      }
      renderProjects()

      expect(
        screen.getByRole('button', { name: 'common:projects.title' })
      ).toHaveAttribute('aria-expanded', 'true')
      expect(projectRow('QA Project')).toHaveAttribute('href', '/project/p-1')
      const folder = screen.getByRole('button', { name: 'Research' })
      expect(folder).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(screen.getByText('Research'))
      expect(folder).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(folder.querySelector('svg')!)
      expect(folder).toHaveAttribute('aria-expanded', 'false')
      expect(navigate).not.toHaveBeenCalled()
    }
  )
})
