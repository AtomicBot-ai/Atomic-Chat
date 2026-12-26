import { fireEvent, render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import { useAgentMode } from '@/hooks/useAgentMode'
import { projectBrowserKey } from '@/lib/pi/navigation'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import { ProjectFolderPanel } from './ProjectFolderPanel'

vi.mock('@/services/agent/tauri', () => ({
  resolveAgentWorkspaceRoot: vi.fn(),
  listAgentWorkspace: async ({ relativePath }: { relativePath?: string }) => {
    const children =
      relativePath === 'src/components'
        ? ['ProjectList.tsx']
        : relativePath === 'src'
          ? ['components', 'App.tsx', 'styles.css']
          : [
              'src',
              'README.md',
              'a-very-long-project-filename-that-must-truncate.tsx',
            ]
    return children.map((name) => ({
      name,
      kind: name.includes('.') ? 'file' : 'directory',
      path: [relativePath, name].filter(Boolean).join('/'),
    }))
  },
}))

it.each([
  [1024, '20px', 'dark', 240, 'rtl'],
  [1280, '13px', 'light', 276, 'ltr'],
] as const)(
  'shows nesting and branch boundaries at %s px',
  async (viewport, font, theme, width, direction) => {
    await page.viewport(viewport, 800)
    setTheme(theme)
    setFontSize(font)
    seedServiceHub()
    useAgentMode
      .getState()
      .setPrimaryRoot(projectBrowserKey('tree'), {
        name: 'Example project',
        rootId: 'root',
        path: '/workspace',
        canEdit: false,
      })
    render(
      withTranslations(
        <div dir={direction} style={{ width, height: 600 }}>
          <ProjectFolderPanel projectId="tree" onClose={vi.fn()} />
        </div>
      )
    )
    fireEvent.click(await screen.findByRole('button', { name: 'src' }))
    const components = await screen.findByRole('button', { name: 'components' })
    fireEvent.click(components)
    await screen.findByText('ProjectList.tsx')
    await settle()
    expectNoHorizontalOverflow(screen.getByRole('complementary'))
    const bounds = (name: string) =>
      screen.getByText(name, { exact: true }).getBoundingClientRect()
    const leading = (name: string) => {
      const box = bounds(name)
      return direction === 'rtl' ? -box.right : box.left
    }
    const root = leading('Example project')
    const source = leading('src')
    const nested = leading('components')
    const file = leading('ProjectList.tsx')
    expect(source - root).toBeCloseTo(20, 0)
    expect(nested - source).toBeCloseTo(20, 0)
    expect(file - nested).toBeCloseTo(20, 0)
    expect(leading('App.tsx')).toBeCloseTo(nested, 0)
    expect(leading('README.md')).toBeCloseTo(source, 0)

    const withinBranch = bounds('styles.css').top - bounds('App.tsx').bottom
    const afterBranch = bounds('App.tsx').top - bounds('ProjectList.tsx').bottom
    expect(afterBranch - withinBranch).toBeCloseTo(6, 0)

    fireEvent.click(components)
    await settle()
    const whenClosed = bounds('App.tsx').top - bounds('components').bottom
    expect(whenClosed).toBeCloseTo(withinBranch, 0)
  }
)
