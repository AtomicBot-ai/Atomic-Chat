import { render, screen, within } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import type { ComponentType, ReactNode } from 'react'
import { Route } from '@/routes/project/$projectId'
import { useThreads } from '@/hooks/useThreads'
import { useMessages } from '@/hooks/useMessages'
import { seedServiceHub } from '@/test/service-hub'
import {
  expectNoHorizontalOverflow,
  expectVerticallyCentered,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'

const project = vi.hoisted(() => ({
  id: 'alpha',
  name: 'Documentation' + '-long-project-name'.repeat(7),
}))
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useSearch: () => ({}),
  }),
  useParams: () => ({ projectId: project.id }),
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    params: _params,
    ...props
  }: {
    children: ReactNode
    to: string
    params?: unknown
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('@/constants/integrations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/constants/integrations')>()),
  currentDesktopPlatform: () => 'linux',
}))
vi.mock('@/lib/platform/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/utils')>()),
  isPlatformTauri: () => true,
}))
vi.mock('@/components/ui/sidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/sidebar')>()),
  useSidebar: () => ({ isMobile: false }),
}))
vi.mock('@/containers/AgentWorkspaceLayout', () => ({
  AgentWorkspaceLayout: ({ children }: { children: ReactNode }) => (
    <main className="h-full w-full">{children}</main>
  ),
}))
vi.mock('@/containers/ChatInput', () => ({
  default: () => <textarea className="w-full" aria-label="Message" />,
}))
vi.mock('@/containers/TaskComposer', () => ({ TaskComposer: () => null }))
vi.mock('@/containers/dialogs', () => ({
  DeleteThreadDialog: () => null,
  RenameThreadDialog: () => null,
}))
vi.mock('@/containers/dialogs/AddProjectDialog', () => ({
  default: () => null,
}))
vi.mock('@/containers/dialogs/DeleteProjectDialog', () => ({
  DeleteProjectDialog: () => null,
}))
vi.mock('@/hooks/useAssistant', () => ({
  useAssistant: () => ({ assistants: [] }),
}))
vi.mock('@/hooks/useThreadManagement', () => ({
  useThreadManagement: () => ({ getFolderById: () => project }),
  useThreadManagementStore: (select: (state: object) => unknown) =>
    select({ folders: [project] }),
}))
vi.mock('@/lib/extension', () => ({
  ExtensionManager: {
    getInstance: () => ({
      get: () => ({ listAttachmentsForProject: async () => [] }),
    }),
  },
}))

const ProjectPage = (Route as unknown as { component: ComponentType }).component
it.each([
  [1024, '20px', 'dark', 768],
  [1280, '13px', 'light', 980],
  [1280, '20px', 'light', 330],
] as const)(
  'fits the project history at %s px and %s type with %s theme',
  async (width, font, theme, available) => {
    await page.viewport(width, 800)
    setTheme(theme)
    setFontSize(font)
    seedServiceHub()
    const chat = {
      id: 'chat',
      title: 'Long chat title '.repeat(24),
      metadata: { project },
      updated: 2,
    } as Thread
    const task = {
      id: 'task',
      title: 'Task',
      metadata: { project, kind: 'agent' },
      updated: 4,
    } as Thread
    const other = {
      id: 'other',
      title: 'Elsewhere',
      metadata: { project: { id: 'beta' } },
      updated: 6,
    } as Thread
    useThreads.setState({ threads: { chat, task, other } })
    for (const thread of [chat, task]) {
      useMessages
        .getState()
        .setMessages(thread.id, [
          {
            role: 'user',
            content: [
              { type: 'text', text: { value: 'Long preview '.repeat(20) } },
            ],
          } as never,
        ])
    }
    render(
      withTranslations(
        <div style={{ width: available, height: 760 }}>
          <ProjectPage />
        </div>
      )
    )
    await screen.findByText('Upload')
    await settle()
    const main = screen.getByRole('main')
    expectNoHorizontalOverflow(main)
    const links = within(main).getAllByRole('link')
    expect(links.map((el) => el.getAttribute('href'))).toEqual([
      '/agent/$threadId',
      '/threads/$threadId',
    ])
    for (const link of links) {
      const actions = within(link.closest('li')!).getAllByRole('button')
      expect(actions).toHaveLength(2)
      for (const action of actions) expectVerticallyCentered(link, action)
    }
    const input = screen.getByRole('textbox').getBoundingClientRect()
    expect(input.width).toBeLessThanOrEqual(720)
    expect(input.left).toBeCloseTo(links[0].getBoundingClientRect().left, 0)
  }
)
