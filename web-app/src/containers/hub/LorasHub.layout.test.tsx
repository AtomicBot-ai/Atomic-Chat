import { useState } from 'react'
import {
  act,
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
  DEFAULT_FONT_SIZE,
  expectNoHorizontalOverflow,
  expectOneLine,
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

it.each([
  ['dark', XL_FONT_SIZE, 1024],
  ['light', DEFAULT_FONT_SIZE, 1280],
] as const)(
  'imports a local adapter in the %s theme at %s and %i px',
  async (theme, size, width) => {
    setTheme(theme)
    setFontSize(size)
    await page.viewport(width, 800)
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
    const longModel = 'unsloth/' + 'long-model-name-'.repeat(5) + 'IQ4_XS'
    const choose = vi.spyOn(loras, 'importModels').mockResolvedValue([
      { mode: 'chat', model: longModel },
      { mode: 'chat', model: 'base-q8' },
    ])
    vi.spyOn(loras, 'list').mockResolvedValue({ files: [], downloads: [] })
    vi.spyOn(loras, 'search').mockResolvedValue({ results: [], partial: false })
    const save = vi.spyOn(loras, 'importFile').mockResolvedValue(local)
    const view = render(withTranslations(<LorasHub model="base-q8" />))
    const button = screen.getByRole('button', {
      name: i18n.t('hub:import.button'),
    })
    fireEvent.click(button)
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true))
    expect(choose).not.toHaveBeenCalled()
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog')
    const selector = within(dialog).getByRole('button', {
      name: new RegExp(i18n.t('hub:loras.base')),
    })
    expect(selector.textContent).toContain('base-q8')
    await act(() => page.elementLocator(selector).click())
    const menu = await screen.findByRole('menu')
    await settle()
    expectNoHorizontalOverflow(menu)
    expect(menu.getBoundingClientRect().width).toBeCloseTo(
      selector.getBoundingClientRect().width,
      0
    )
    expect(
      within(menu)
        .getByRole('menuitemradio', { name: /base-q8/ })
        .getAttribute('aria-checked')
    ).toBe('true')
    const option = within(menu).getByRole('menuitemradio', {
      name: new RegExp(longModel),
    })
    await act(() => page.elementLocator(option).click())
    expect(selector.textContent).toContain(longModel)
    expectNoHorizontalOverflow(dialog)
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: i18n.t('hub:loras.import'),
      })
    )
    await screen.findByText('personal.gguf')
    expect(save).toHaveBeenCalledWith('/tmp/personal.gguf', {
      model: longModel,
      mode: 'chat',
    })
    expect(screen.queryByRole('link', { name: 'Hugging Face' })).toBeNull()
    expectNoHorizontalOverflow(view.container)
    view.unmount()
  }
)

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
    screen.getByRole('button', { name: i18n.t('hub:import.button') })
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

it('keeps the adapter size and cancel action visible alongside download progress', async () => {
  await page.viewport(1024, 800)
  setTheme('dark')
  setFontSize(XL_FONT_SIZE)
  vi.spyOn(loras, 'list').mockResolvedValue({
    files: [],
    downloads: [{ taskId: 'lora:' + row.sha256, percent: 100 }],
  })
  vi.spyOn(loras, 'search').mockResolvedValue({
    results: [{ ...row, size: 12.5 * 1024 ** 3 }],
    partial: false,
  })
  const cancel = vi.spyOn(loras, 'cancel').mockResolvedValue(undefined)
  const view = render(
    withTranslations(
      <div style={{ width: 580 }}>
        <LorasHub />
      </div>
    )
  )
  const item = await screen.findByRole('listitem')
  await settle()
  expectNoHorizontalOverflow(item)
  expectOneLine(within(item).getByText('12.50 GB'))
  expectOneLine(within(item).getByText('100%'))
  const button = within(item).getByRole('button', {
    name: i18n.t('hub:drafters.cancel'),
  })
  expect(button).toBeEnabled()
  fireEvent.click(button)
  expect(cancel).toHaveBeenCalledWith(row.sha256)
  view.unmount()
})
