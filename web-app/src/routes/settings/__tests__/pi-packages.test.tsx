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
  useServiceHub: () => ({
    opener: () => ({ open: vi.fn() }),
    dialog: () => ({ open: async () => '/fixtures/my-package' }),
  }),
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
  usePackageSelection.setState({ byChat: {}, installedIds: undefined })
  vi.mocked(invoke).mockReset()
})
afterEach(() => vi.unstubAllGlobals())

it('installs an exact version from search, enables it by default and returns', async () => {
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
  const remove = screen.getByRole('button', { name: 'Remove' })
  expect(remove).toHaveAttribute('data-variant', 'destructive')
  await user.click(remove)
  expect(await screen.findByText('No packages installed')).toBeInTheDocument()
  expect(invoke).toHaveBeenCalledWith('pi_packages_remove', { id: 'review-id' })
})

it('imports a local folder offline enabled and lets the chat disable it', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')))
  const local = { ...installed, localSource: '/fixtures/my-package' }
  let present = false
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'pi_packages_list') return present ? [local] : []
    expect([command, args]).toEqual([
      'pi_packages_import_folder',
      { path: local.localSource },
    ])
    present = true
    return local
  })
  const user = userEvent.setup()
  render(
    withTranslations(
      <PackagesPage scope="draft" restricted={false} back={vi.fn()} />
    )
  )
  await user.click(screen.getByRole('button', { name: 'Add package' }))
  await user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await user.click(screen.getByRole('button', { name: 'Import' }))
  const toggle = await screen.findByRole('switch')
  expect(toggle).toBeChecked()
  await user.click(toggle)
  expect(usePackageSelection.getState().byChat.draft).toEqual([])
  await user.click(screen.getByRole('button', { name: /Manage pi-reviewer/ }))
  expect(screen.queryByText('npm ↗')).not.toBeInTheDocument()
})

it('rejects invalid config and pins an unlisted npm package to the resolved version', async () => {
  let present = false
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'pi_packages_list') return present ? [installed] : []
    expect([command, args]).toEqual([
      'pi_packages_install',
      { name: installed.name, version: installed.version },
    ])
    present = true
    return installed
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!url.includes('registry.npmjs')) throw new Error('No index')
      expect(url.endsWith('/pi-reviewer/latest')).toBe(true)
      return Response.json({ ...installed, pi: { prompts: ['review.md'] } })
    })
  )
  const user = userEvent.setup()
  render(withTranslations(<PackagesPage restricted={false} back={vi.fn()} />))
  await user.click(screen.getByRole('button', { name: 'Import config' }))
  const json = screen.getByRole('textbox', { name: 'JSON' })
  await user.click(json)
  await user.paste('{"packages":["../outside"]}')
  await user.click(screen.getByRole('button', { name: 'Import' }))
  expect(screen.getByRole('alert')).toHaveTextContent('unique npm names')
  await user.clear(json)
  await user.paste('{"packages":["npm:pi-reviewer"]}')
  await user.click(screen.getByRole('button', { name: 'Import' }))
  expect(
    await screen.findByRole('button', { name: 'Manage pi-reviewer' })
  ).toBeInTheDocument()
})
