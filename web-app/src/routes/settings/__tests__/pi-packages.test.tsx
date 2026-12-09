import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '@tauri-apps/api/core'
import { PackagesPage } from '../pi-packages'
import {
  usePackageSelection,
  usePiPackages,
  type InstalledPackage,
} from '@/stores/pi-packages'
import { withTranslations } from '@/test/layout'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@/containers/HeaderPage', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <header>{children}</header>
  ),
}))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ opener: () => ({ open: vi.fn() }) }),
}))
const installed: InstalledPackage = {
  id: 'review-id',
  directory: 'version',
  name: 'pi-reviewer',
  version: '1.0.0',
  description: 'Review changes',
  extensions: false,
  themes: false,
  prompts: ['review.md'],
  skills: [],
}
beforeEach(() => {
  localStorage.clear()
  usePiPackages.setState({
    installed: [],
    loaded: false,
    error: undefined,
    busy: undefined,
  })
  usePackageSelection.setState({ byChat: {} })
  vi.mocked(invoke).mockReset()
})
afterEach(() => vi.unstubAllGlobals())

it('installs an exact version from search, selects it only in the originating draft and returns', async () => {
  const back = vi.fn()
  let present = false
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'pi_packages_list') return present ? [installed] : []
    expect(args).toEqual({ name: installed.name, version: installed.version })
    present = true
    return installed
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.includes('registry.npmjs')
          ? {
              ...installed,
              keywords: ['pi-package'],
              pi: { prompts: ['review.md'] },
            }
          : {
              schemaVersion: 1,
              generatedAt: '2026-12-09',
              packages: [{ ...installed, downloads: 1 }],
            }
      )
    )
  )
  const user = userEvent.setup()
  render(
    withTranslations(
      <PackagesPage scope="draft" restricted={false} back={back} />
    )
  )
  await user.type(screen.getByRole('searchbox'), 'reviewer')
  await user.click(await screen.findByRole('button', { name: /pi-reviewer/ }))
  await user.click(
    await screen.findByRole('button', {
      name: 'Install and enable in this chat',
    })
  )
  await waitFor(() => expect(back).toHaveBeenCalledOnce())
  expect(usePackageSelection.getState().byChat).toEqual({
    draft: ['review-id'],
  })
})

it('allows removal from the installed tab offline', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')))
  vi.mocked(invoke)
    .mockResolvedValueOnce([installed])
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce([])
  const user = userEvent.setup()
  render(withTranslations(<PackagesPage restricted={false} back={vi.fn()} />))
  await user.click(screen.getByRole('button', { name: 'Installed' }))
  await user.click(await screen.findByRole('button', { name: /pi-reviewer/ }))
  await user.click(screen.getByRole('button', { name: 'Remove' }))
  expect(await screen.findByText('No packages installed')).toBeInTheDocument()
  expect(invoke).toHaveBeenCalledWith('pi_packages_remove', { id: 'review-id' })
})
