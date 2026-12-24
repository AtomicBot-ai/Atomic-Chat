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
      name: 'Install',
    })
  )
  expect(present).toBe(false)
  expect(screen.getByText(/enabled in all Agent tasks/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Confirm installation' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Installed')
  expect(back).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Back to task' }))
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
  const remove = screen.getByRole('button', { name: 'Remove from app' })
  expect(remove).toHaveAttribute('data-variant', 'destructive')
  await user.click(remove)
  expect(invoke).not.toHaveBeenCalledWith(
    'pi_packages_remove',
    expect.anything()
  )
  await user.click(screen.getByRole('button', { name: 'Confirm removal' }))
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

it('retries the exact install after an error and never assumes the scope is a publisher', async () => {
  const item = { ...installed, name: '@scope/pi-reviewer' }
  let attempts = 0
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'pi_packages_list') return attempts === 2 ? [item] : []
    expect(args).toEqual({ name: item.name, version: item.version })
    if (++attempts === 1) throw new Error('No space')
    return item
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.includes('registry.npmjs')
          ? {
              ...item,
              _npmUser: { name: 'actual-publisher' },
              pi: { prompts: ['review.md'] },
            }
          : {
              schemaVersion: 1,
              generatedAt: '2026-12-09',
              packages: [{ ...item, downloads: 1 }],
            }
      )
    )
  )
  const user = userEvent.setup()
  render(
    withTranslations(
      <PackagesPage
        scope="task"
        initialQuery="reviewer"
        restricted={false}
        back={vi.fn()}
      />
    )
  )
  expect(screen.getByRole('searchbox')).toHaveValue('reviewer')
  await user.click(await screen.findByRole('button', { name: /@scope/ }))
  expect(await screen.findByText(/actual-publisher/)).toBeVisible()
  expect(screen.getByText('/review')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Install' }))
  await user.click(screen.getByRole('button', { name: 'Confirm installation' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('No space')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Installed')
  expect(attempts).toBe(2)
})
