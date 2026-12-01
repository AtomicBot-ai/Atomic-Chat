import { useState } from 'react'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import * as service from '@/hooks/useServiceHub'
import { page } from '@vitest/browser/context'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/setup'
import {
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'
import {
  loras,
  useLoraInventoryVersion,
  type Lora,
  type LoraMode,
} from '@/services/loras'
import { LoraPicker } from '../LoraPicker'
import { LorasHub } from './LorasHub'
import { route } from '@/constants/routes'
vi.mock('@/hooks/useServiceHub', { spy: true })
const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))
const row: Lora = {
  sha256: 'a'.repeat(64),
  mode: 'image',
  repo: 'publisher/' + 'long-model-name-'.repeat(8),
  target: 'model/testing',
  file: 'long-weight-file-name-'.repeat(6) + 'adapter.safetensors',
  size: 161287952,
}
afterEach(async () => {
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})
it.each([
  ['en', 'light', 'chat'],
  ['ru', 'dark', 'image'],
  ['en', 'dark', 'video'],
] as const)(
  'installs and selects a patch in the narrow %s sidebar (%s, %s)',
  async (language, theme, mode: LoraMode) => {
    await i18n.changeLanguage(language)
    setFontSize(XL_FONT_SIZE)
    setTheme(theme)
    await page.viewport(1024, 800)
    let installed = false
    let adapterId: string | null = null
    const refresh = () =>
      useLoraInventoryVersion.setState((s) => ({ version: s.version + 1 }))
    vi.spyOn(loras, 'list').mockImplementation(async () => ({
      files: installed ? [row] : [],
      downloads: [],
    }))
    vi.spyOn(loras, 'search').mockResolvedValue({
      results: [row],
      partial: false,
    })
    vi.spyOn(loras, 'choices').mockImplementation(async () => ({
      target: row.target,
      source: row.repo,
      adapterId,
      files: installed ? [row] : [],
    }))
    vi.spyOn(loras, 'install').mockImplementation(async () => {
      installed = true
      refresh()
    })
    vi.spyOn(loras, 'select').mockImplementation(async (_mode, _model, id) => {
      adapterId = id
    })
    function Panel() {
      const [target, setTarget] = useState<string>()
      navigate.mockImplementation(({ search }) => setTarget(search.target))
      return (
        <div style={{ width: 320 }}>
          <LoraPicker mode={mode} model="model:q4" />
          <LorasHub target={target} onClear={() => setTarget(undefined)} />
        </div>
      )
    }
    const view = render(withTranslations(<Panel />))
    const select = screen.getByRole('combobox', {
      name: 'LoRA',
    }) as HTMLSelectElement
    await screen.findByRole('option', { name: i18n.t('hub:loras.none') })
    expect(select.disabled).toBe(true)
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('hub:loras.find') })
    )
    expect(navigate).toHaveBeenCalledWith({
      to: route.hub.index,
      search: {
        category: 'loras',
        model: 'model:q4',
        target: row.target,
        source: row.repo,
      },
    })
    const link = await screen.findByRole('link', { name: 'Hugging Face' })
    expect(link.getAttribute('href')).toBe(`https://huggingface.co/${row.repo}`)
    expect(link.getAttribute('target')).toBe('_blank')
    fireEvent.click(
      await screen.findByRole('button', {
        name: i18n.t('hub:drafters.download'),
      })
    )
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.change(select, { target: { value: row.sha256 } })
    await waitFor(() => expect(select.value).toBe(row.sha256))
    expect(adapterId).toBe(row.sha256)
    fireEvent.change(select, { target: { value: '' } })
    await waitFor(() => expect(adapterId).toBeNull())
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('hub:drafters.clear') })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: i18n.t('hub:drafters.clear') })
      ).toBeNull()
    )
    await settle()
    expectNoHorizontalOverflow(view.container.firstElementChild as HTMLElement)
    view.unmount()
  }
)

it('imports a local adapter for the originating installation and refreshes the Hub', async () => {
  const local: Lora = {
    file: 'personal.gguf',
    source: 'local',
    mode: 'chat',
    sha256: 'b'.repeat(64),
    target: 'author/base',
    size: 128,
  }
  const picked = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValue('/tmp/personal.gguf')
  vi.mocked(service.getServiceHub).mockReturnValue({
    dialog: () => ({ open: picked }),
  } as unknown as ReturnType<typeof service.getServiceHub>)
  const choose = vi.spyOn(loras, 'importModels').mockResolvedValue([
    { mode: 'chat', model: 'base-q4' },
    { mode: 'chat', model: 'base-q8' },
  ])
  vi.spyOn(loras, 'list').mockResolvedValue({ files: [], downloads: [] })
  vi.spyOn(loras, 'search').mockResolvedValue({ results: [], partial: false })
  const save = vi.spyOn(loras, 'importFile').mockResolvedValue(local)
  const view = render(withTranslations(<LorasHub model="base-q8" />))
  const button = screen.getByRole('button', {
    name: i18n.t('hub:loras.import'),
  })
  fireEvent.click(button)
  await waitFor(() => expect(button).not.toHaveProperty('disabled', true))
  expect(choose).not.toHaveBeenCalled()
  fireEvent.click(button)
  const selector = await screen.findByRole('combobox', {
    name: i18n.t('hub:loras.base'),
  })
  expect(selector).toHaveProperty('value', 'base-q8')
  fireEvent.change(selector, { target: { value: 'base-q4' } })
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: i18n.t('hub:loras.import'),
    })
  )
  await screen.findByText('personal.gguf')
  expect(save).toHaveBeenCalledWith('/tmp/personal.gguf', {
    model: 'base-q4',
    mode: 'chat',
  })
  expect(screen.queryByRole('link', { name: 'Hugging Face' })).toBeNull()
  expectNoHorizontalOverflow(view.container)
  view.unmount()
})

it('explains an empty diffusion base list and lets the user cancel', async () => {
  vi.mocked(service.getServiceHub).mockReturnValue({
    dialog: () => ({ open: async () => '/tmp/style.safetensors' }),
  } as unknown as ReturnType<typeof service.getServiceHub>)
  const choose = vi.spyOn(loras, 'importModels').mockResolvedValue([])
  const save = vi.spyOn(loras, 'importFile')
  vi.spyOn(loras, 'list').mockResolvedValue({ files: [], downloads: [] })
  vi.spyOn(loras, 'search').mockResolvedValue({ results: [], partial: false })
  const view = render(withTranslations(<LorasHub />))
  fireEvent.click(
    screen.getByRole('button', { name: i18n.t('hub:loras.import') })
  )
  const dialog = within(await screen.findByRole('dialog'))
  expect(choose).toHaveBeenCalledWith('safetensors')
  expect(dialog.getByRole('status').textContent).toBe(
    i18n.t('hub:loras.noBases')
  )
  expect(
    dialog.getByRole('button', { name: i18n.t('hub:loras.import') })
  ).toHaveProperty('disabled', true)
  fireEvent.click(dialog.getByRole('button', { name: i18n.t('common:cancel') }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(save).not.toHaveBeenCalled()
  view.unmount()
})
