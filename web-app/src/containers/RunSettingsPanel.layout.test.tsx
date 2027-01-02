import { render, screen } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import {
  AssistantSettingsButton,
  WorkspaceSettingsProvider,
} from './chatInput/AssistantSettingsButton'
import { loras } from '@/services/loras'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RunSettingsPanel } from '@/containers/RunSettingsPanel'
import { useAssistant } from '@/hooks/useAssistant'
import { useModelProvider } from '@/hooks/useModelProvider'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useThreads } from '@/hooks/useThreads'
import type { ModelsService } from '@/services/models/types'
import { drafters } from '@/services/drafters'
import { seedServiceHub } from '@/test/service-hub'
import {
  DEFAULT_FONT_SIZE,
  setTheme,
  expectNoHorizontalOverflow,
  setFontSize,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

function seedLocalModel(provider = 'llamacpp') {
  const model = {
    id: 'test-model',
    name: 'Test model',
    settings: {
      ngl: {
        key: 'ngl',
        title: 'GPU Layers',
        description: 'Layers offloaded to the GPU.',
        controller_type: 'input',
        controller_props: { type: 'number', value: 99 },
      },
      ctx_len: {
        key: 'ctx_len',
        title: 'Context Size',
        description: 'Size of the prompt context.',
        controller_type: 'input',
        controller_props: {
          type: 'number',
          value: 8192,
          min: 0,
          max: 65536,
          step: 1024,
        },
      },
    },
  } as unknown as Model
  useModelProvider.setState({
    providers: [{ provider, models: [model] } as ModelProvider],
    selectedProvider: provider,
    selectedModel: model,
  })
}

beforeEach(() => {
  seedServiceHub({
    models: {
      stopModel: vi.fn(),
      startModel: vi.fn(),
      getActiveModels: vi.fn().mockResolvedValue([]),
    } as unknown as ModelsService,
  })
  useThreads.setState({ currentThreadId: undefined })
  useAssistant.setState({
    assistants: [
      {
        id: 'writer',
        name: 'Writer',
        avatar: '✍️',
        instructions: 'Be terse.',
        parameters: { temperature: 0.7, top_p: 0.8 },
      } as unknown as Assistant,
    ],
    defaultAssistantId: 'writer',
    pendingAssistant: undefined,
  })
  seedLocalModel()
})

afterEach(async () => {
  await page.viewport(1280, 800)
})

const inside = (child: Element, parent: Element) => {
  const c = child.getBoundingClientRect()
  const p = parent.getBoundingClientRect()
  return c.top >= p.top - 0.5 && c.bottom <= p.bottom + 0.5
}

describe('Run settings panel header (Chromium)', () => {
  it('clears the assistant on an existing thread from the dropdown', async () => {
    const [writer] = useAssistant.getState().assistants
    useThreads.setState({
      currentThreadId: 'current',
      threads: {
        current: {
          id: 'current',
          title: 'Chat',
          updated: 1,
          assistants: [writer],
        },
      },
    })
    const updateThread = vi.fn().mockResolvedValue(undefined)
    const hub = getServiceHub()
    vi.spyOn(hub, 'threads').mockReturnValue({ ...hub.threads(), updateThread })
    render(withTranslations(<RunSettingsPanel onClose={vi.fn()} />))
    await page.getByRole('button', { name: 'Writer' }).click()
    await page.getByRole('menuitem', { name: /None/ }).click()
    await expect
      .element(page.getByRole('button', { name: /None/ }))
      .toBeVisible()
    expect(updateThread).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'current', assistants: [] })
    )
    expect(useAssistant.getState().pendingAssistant).toBeUndefined()
  })

  // QA on 2.2.21: the title, the close button and Reset to defaults scrolled
  // away with the settings, so closing the panel took a scroll back up.
  it.each(['16px', XL_FONT_SIZE])(
    'stays in view while the settings scroll / %s',
    async (fontSize) => {
      await page.viewport(1228, 600)
      setFontSize(fontSize)
      render(
        withTranslations(
          <div style={{ width: 300, height: 420 }}>
            <RunSettingsPanel onClose={vi.fn()} />
          </div>
        )
      )
      await settle()

      const panel = document.querySelector('aside')!
      const close = screen.getByRole('button', {
        name: 'Close assistant settings',
      })
      const reset = screen.getByRole('button', { name: /Reset to defaults/ })
      const title = screen.getByRole('heading', { name: 'Assistant settings' })
      const scroller = [...panel.querySelectorAll<HTMLElement>('*')].find(
        (el) => getComputedStyle(el).overflowY === 'auto'
      )!
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
      const before = [title, close, reset].map(
        (el) => el.getBoundingClientRect().top
      )

      scroller.scrollTop = scroller.scrollHeight
      await settle()

      expect(scroller.scrollTop).toBeGreaterThan(0)
      for (const [i, el] of [title, close, reset].entries()) {
        expect(el.getBoundingClientRect().top).toBeCloseTo(before[i], 0)
        expect(inside(el, panel)).toBe(true)
        // Nothing scrolled underneath covers the header.
        const box = el.getBoundingClientRect()
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2
        )
        expect(el.contains(hit)).toBe(true)
      }
      expectNoHorizontalOverflow(panel)
    }
  )
})

it.each([
  [1024, XL_FONT_SIZE, 'dark'],
  [1280, DEFAULT_FONT_SIZE, 'light'],
] as const)('fits the atomic-engine output limit at %i px', async (width, font, theme) => {
  await page.viewport(width, 720)
  setTheme(theme)
  setFontSize(font)
  seedLocalModel('atomic-engine')
  render(
    withTranslations(
      <div style={{ width: 280, height: 540 }}>
        <RunSettingsPanel onClose={vi.fn()} />
      </div>
    )
  )
  const input = screen.getByLabelText('Max output tokens')
  await settle()
  expect(input).toHaveAttribute('placeholder', 'Auto')
  expectNoHorizontalOverflow(document.querySelector('aside')!)
})

it('shows drafter discovery between context and advanced settings before any download', async () => {
  seedLocalModel('llamacpp-upstream')
  vi.spyOn(drafters, 'choices').mockResolvedValue({
    files: [],
    id: null,
    target: 'org/base',
  })
  await page.viewport(1024, 680)
  setFontSize(XL_FONT_SIZE)
  render(
    withTranslations(
      <div style={{ width: 260, height: 540 }}>
        <RunSettingsPanel onClose={vi.fn()} />
      </div>
    )
  )
  const find = await screen.findByRole('button', { name: 'Find drafters' })
  const picker = screen.getByRole('button', { name: /^Drafter / })
  expect((picker as HTMLButtonElement).disabled).toBe(true)
  const context = screen.getByText('Context Size')
  const advanced = screen.getByRole('switch', { name: 'Advanced settings' })
  expect(context.getBoundingClientRect().bottom).toBeLessThan(
    find.getBoundingClientRect().top
  )
  expect(picker.getBoundingClientRect().bottom).toBeLessThan(
    advanced.getBoundingClientRect().top
  )
  expectNoHorizontalOverflow(document.querySelector('aside')!)
})

function mountSettingsButton() {
  render(
    withTranslations(
      <WorkspaceSettingsProvider
        value={{
          threadId: 'draft',
          isGenerating: false,
          register: vi.fn(),
          closeSidebar: vi.fn(),
        }}
      >
        <div style={{ position: 'fixed', bottom: 80, right: 22 }}>
          <AssistantSettingsButton />
        </div>
      </WorkspaceSettingsProvider>
    )
  )
  return screen.getByRole('button', { name: 'Assistant settings' })
}

it.each([
  [390, 720, XL_FONT_SIZE, 'dark'],
  [1280, 800, DEFAULT_FONT_SIZE, 'light'],
] as const)(
  'anchors settings to the wrench and scrolls below the title at %i px',
  async (width, height, fontSize, theme) => {
    await page.viewport(width, height)
    setTheme(theme)
    setFontSize(fontSize)
    seedLocalModel('llamacpp-upstream')
    vi.spyOn(drafters, 'choices').mockResolvedValue({
      files: [],
      id: null,
      target: 'org/base',
    })
    vi.spyOn(loras, 'choices').mockResolvedValue({
      files: [],
      adapterId: null,
      target: 'org/base',
    })
    const trigger = mountSettingsButton()
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', {
      name: 'Assistant settings',
    })
    await screen.findByRole('button', { name: /Open in Models.*Drafter/ })
    await settle()
    const bounds = dialog.getBoundingClientRect()
    const anchor = trigger.getBoundingClientRect()
    const frame = dialog.querySelector('.atomic-menu-callout-frame')!
    expect(frame.querySelector('path')?.getAttribute('d')).toBeTruthy()
    expect(getComputedStyle(frame).stroke).toBe('rgba(0, 0, 0, 0)')
    expect(dialog.querySelector('.composer-menu-pointer')).toBeNull()
    const pointer = dialog
      .querySelector('.atomic-menu-callout-anchor')!
      .getBoundingClientRect()
    expect(bounds.width).toBeCloseTo(Math.min(width - 24, 448), 0)
    expect(bounds.top).toBeGreaterThanOrEqual(11)
    expect(bounds.bottom).toBeLessThan(anchor.top)
    expect(
      Math.abs(
        pointer.left + pointer.width / 2 - anchor.left - anchor.width / 2
      )
    ).toBeLessThan(2)
    expectNoHorizontalOverflow(dialog.querySelector('aside')!)
    const close = screen.getByRole('button', {
      name: 'Close assistant settings',
    })
    const headerTop = close.getBoundingClientRect().top
    const prompt = screen.getByRole('button', { name: 'System prompt' })
    expect(prompt).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(prompt)
    expect(screen.getByRole('textbox', { name: 'System prompt' })).toHaveValue(
      'Be terse.'
    )
    const scroll = dialog.querySelector<HTMLElement>(
      '.assistant-settings-scroll'
    )!
    const advanced = screen.getByRole('switch', { name: 'Advanced settings' })
    await userEvent.click(advanced)
    await settle()
    expect(advanced).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('GPU Layers')).toBeInTheDocument()
    expectNoHorizontalOverflow(dialog.querySelector('aside')!)
    scroll.scrollTop = scroll.scrollHeight
    await settle()
    expect(scroll.scrollTop).toBeGreaterThan(0)
    expect(close.getBoundingClientRect().top).toBeCloseTo(headerTop, 0)
    expect(
      inside(screen.getByRole('button', { name: 'Reset to defaults' }), scroll)
    ).toBe(true)
    await userEvent.keyboard('{Escape}')
    await settle()
    await expect.element(trigger).toHaveFocus()
    expect(screen.queryByRole('dialog')).toBeNull()
  }
)

it('keeps assistant settings open through the nested picker and assistant editor', async () => {
  await page.viewport(1280, 800)
  setFontSize(DEFAULT_FONT_SIZE)
  const trigger = mountSettingsButton()
  await userEvent.click(trigger)
  await userEvent.click(await screen.findByRole('button', { name: 'Writer' }))
  await userEvent.click(
    await screen.findByRole('menuitem', { name: 'Add Assistant' })
  )
  await screen.findByRole('dialog', { name: 'Add Assistant' })
  await settle()
  await userEvent.keyboard('{Escape}')
  await settle()
  await expect
    .element(page.getByRole('dialog', { name: 'Assistant settings' }))
    .toBeVisible()
  await userEvent.click(
    screen.getByRole('button', { name: 'Close assistant settings' })
  )
  await settle()
  await expect.element(trigger).toHaveFocus()
})
