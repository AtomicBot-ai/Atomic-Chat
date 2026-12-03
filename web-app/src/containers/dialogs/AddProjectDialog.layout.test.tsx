import { render, screen } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it, vi } from 'vitest'
import { useAgentMode } from '@/hooks/useAgentMode'
import { taskDraftKey } from '@/lib/pi/navigation'
import { seedServiceHub } from '@/test/service-hub'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import AddProjectDialog from './AddProjectDialog'

vi.mock('@/constants/integrations', async (load) => ({
  ...(await load<typeof import('@/constants/integrations')>()),
  currentDesktopPlatform: () => 'macos',
}))

it.each([
  [1024, XL_FONT_SIZE, 'dark'],
  [1280, DEFAULT_FONT_SIZE, 'light'],
] as const)(
  'keeps a long project workspace path inside the dialog at %s px',
  async (width, size, theme) => {
    await page.viewport(width, 800)
    setFontSize(size)
    setTheme(theme)
    seedServiceHub()
    const path =
      '/Projects/' + 'репозиторий-с-длинным-именем/'.repeat(8) + 'source'
    useAgentMode.getState().setWorkingDir(taskDraftKey('layout'), path)
    render(
      withTranslations(
        <AddProjectDialog
          open
          editingKey="layout"
          initialData={{ id: 'layout', name: 'Project', updated_at: 1 }}
          onOpenChange={() => {}}
          onSave={() => {}}
        />
      )
    )
    const dialog = screen.getByRole('dialog')
    await settle(dialog)
    expectNoHorizontalOverflow(dialog)
    const button = screen.getByTitle(path)
    expect(button.getBoundingClientRect().width).toBeGreaterThan(80)
  }
)
