import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatInput from './ChatInput'
import { TaskComposer } from './TaskComposer'
import { useAgentMode } from '@/hooks/useAgentMode'
import i18n from '@/i18n/setup'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useThreads } from '@/hooks/useThreads'
import { usePrompt } from '@/hooks/usePrompt'
import { seedServiceHub } from '@/test/service-hub'
import {
  expectNoHorizontalOverflow,
  expectOneLine,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'

// motion reads the media query once per page, so the preference is stubbed.
const motionPrefs = vi.hoisted(() => ({ reduced: false }))
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => motionPrefs.reduced,
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: vi.fn() }),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/hooks/useTools', () => ({ useTools: vi.fn() }))
vi.mock('@/hooks/useAgentSkills', () => ({
  useAgentSkills: () => ({ skills: [], loading: false, setEnabled: vi.fn() }),
}))
vi.mock('@/containers/chatInput/useTauriDragDrop', () => ({
  useTauriDragDrop: vi.fn(),
}))
vi.mock('@/lib/extension', () => ({
  ExtensionManager: { getInstance: () => ({ get: () => undefined }) },
}))
// A model pill as wide as the real shell, named or folded down to its mark,
// and a microphone of the real toggle's size: the reveal is measured against
// its neighbours.
vi.mock('@/containers/DropdownModelProvider', () => ({
  default: ({
    className,
    compact,
  }: {
    className?: string
    compact?: boolean
  }) => (
    <button
      data-testid="model-pill"
      data-compact={compact ? 'true' : 'false'}
      className={className}
      style={{
        width: compact ? '5rem' : '10.5rem',
        height: 28,
        flexShrink: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      }}
    >
      {compact ? null : 'Qwen3.5 35B A3B Instruct'}
    </button>
  ),
}))
vi.mock('@/containers/VoiceInputToggle', () => ({
  default: ({ className }: { className?: string }) => (
    <button
      data-testid="voice-toggle"
      className={className}
      style={{ width: 24, height: 24, flexShrink: 0 }}
    />
  ),
}))
vi.mock('@/containers/DropdownPlugins', () => ({
  default: ({
    children,
  }: Pick<
    React.ComponentProps<typeof import('./DropdownPlugins').default>,
    'children'
  >) => children(false, 0, 0),
}))
vi.mock('@/containers/ReplyModelGate', () => ({ ReplyModelGate: () => null }))
vi.mock('@/components/TokenCounter', () => ({ TokenCounter: () => null }))

const nextFrames = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  )
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  seedServiceHub()
  motionPrefs.reduced = false
  useAgentMode.setState({ defaultApprovalMode: undefined, approvalModes: {} })
  useThreads.setState({ currentThreadId: undefined })
  usePrompt.setState({ prompt: '' })
})

afterEach(async () => {
  i18n.changeLanguage('en')
  await page.viewport(1280, 800)
})

function renderComposer(width: number) {
  return render(
    withTranslations(
      <div className="app-shell">
        <div style={{ marginLeft: width >= 1024 ? 304 : 0, padding: 16 }}>
          <ChatInput />
        </div>
      </div>
    )
  )
}

const typeMessage = (value: string) =>
  act(async () => {
    fireEvent.change(screen.getByTestId('chat-input'), { target: { value } })
  })

const cases = [1280, 1024, 360].flatMap((width) =>
  ['16px', XL_FONT_SIZE].flatMap((fontSize) =>
    (['light', 'dark'] as const).map((theme) => ({ width, fontSize, theme }))
  )
)

describe('Composer toolbar and Send reveal (Chromium)', () => {
  it.each(['16px', XL_FONT_SIZE])(
    'sizes empty lines to the input font at %s',
    async (size) => {
      setFontSize(size)
      renderComposer(1024)
      const input = screen.getByTestId('chat-input')
      await typeMessage('First line\nSecond line\n')
      await settle()
      const style = getComputedStyle(input)
      const line = parseFloat(style.lineHeight)
      expect(line).toBeLessThanOrEqual(parseFloat(style.fontSize) * 1.45)
      expect(input.clientHeight).toBeCloseTo(3 * line, -1)
    }
  )

  it.each([360, 1280])(
    'keeps the plan decision inside the editable composer at %s px',
    async (width) => {
      await page.viewport(width, 800)
      setFontSize(XL_FONT_SIZE)
      const onExecute = vi.fn()
      const onSkip = vi.fn()
      const composer = (show: boolean) =>
        withTranslations(
          <div style={{ maxWidth: width - 32 }}>
            <ChatInput
              mode="agent"
              composerKey="decision"
              planDecision={show ? { onExecute, onSkip } : undefined}
            />
          </div>
        )
      const view = render(composer(false))
      await settle()
      const input = screen.getByTestId('chat-input')
      const shell = input.closest<HTMLElement>('[data-drop-zone]')!
      const regularHeight = shell.getBoundingClientRect().height
      view.rerender(composer(true))
      await settle()
      const choice = within(shell).getByRole('button', { name: 'Execute plan' })
      expect(shell.getBoundingClientRect().height).toBeGreaterThan(
        regularHeight
      )
      expect(choice.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        input.getBoundingClientRect().top
      )
      expect(input).toHaveAttribute(
        'placeholder',
        'Describe what you’d like to change…'
      )
      expectNoHorizontalOverflow(shell)
      fireEvent.click(choice)
      expect(onExecute).toHaveBeenCalledOnce()
      await typeMessage('Change the verification step')
      expect(choice).toBeDisabled()
      fireEvent.click(within(shell).getByRole('button', { name: 'Skip' }))
      expect(onSkip).toHaveBeenCalledOnce()
      view.rerender(composer(false))
      expect(input).toHaveValue('Change the verification step')
      expect(screen.queryByRole('button', { name: 'Execute plan' })).toBeNull()
    }
  )

  it('opens agent actions from the keyboard and keeps the draft usable in plan mode', async () => {
    await page.viewport(360, 800)
    setFontSize(XL_FONT_SIZE)
    const { container } = render(
      withTranslations(<ChatInput mode="agent" composerKey="plan-layout" />)
    )
    await typeMessage('Research this change')
    const actions = screen.getByRole('button', { name: 'Composer actions' })
    fireEvent.keyDown(actions, { key: 'Enter' })
    const toggle = await screen.findByRole('menuitemcheckbox', {
      name: 'Plan',
    })
    fireEvent.keyDown(toggle, { key: 'Enter' })
    const plan = await within(
      screen.getByTestId('composer-toolbar')
    ).findByRole('button', { name: 'Exit Plan' })
    await settle()
    expectNoHorizontalOverflow(
      container.querySelector<HTMLElement>('[data-composer-anchor]')!
    )
    expect(screen.getByTestId('chat-input')).toHaveValue('Research this change')
    fireEvent.click(plan)
    expect(screen.getByTestId('chat-input')).toHaveValue('Research this change')
    expect(screen.queryByRole('button', { name: 'Exit Plan' })).toBeNull()
    const pick = vi.spyOn(
      container.querySelector<HTMLInputElement>('input[type=file]')!,
      'click'
    )
    fireEvent.keyDown(actions, { key: 'Enter' })
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Attach files' })
    )
    expect(pick).toHaveBeenCalledOnce()
  })

  it.each(cases)(
    'fits active Plan, model and Send at $width / $fontSize / $theme',
    async ({ width, fontSize, theme }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      setTheme(theme)
      motionPrefs.reduced = true
      i18n.changeLanguage(theme === 'dark' ? 'ru' : 'en')
      const previousServers = useMCPServers.getState().mcpServers
      useMCPServers.setState({
        mcpServers: { exa: { command: '', args: [], env: {}, active: false } },
      })
      useAgentMode.getState().setPlanMode('plan-fit', true)
      render(
        withTranslations(<ChatInput mode="agent" composerKey="plan-fit" />)
      )
      await typeMessage('Research this change')
      const toolbar = screen.getByTestId('composer-toolbar')
      const plan = within(toolbar).getByRole('button', {
        name: i18n.t('chat:pi.exitPlanMode'),
      })
      await settle()
      expectOneLine(within(plan).getByText(i18n.t('chat:pi.planMode')))
      const access = within(toolbar)
        .getByRole('button', {
          name: i18n.t('chat:agentApprovals.skipSelected'),
        })
        .getBoundingClientRect()
      const active = plan.getBoundingClientRect()
      const plugins = within(toolbar).getByRole('button', {
        name: i18n.t('common:tools'),
      })
      const search = within(toolbar).getByRole('button', {
        name: i18n.t('common:webSearchToggleDisabled'),
      })
      const stable = [
        plugins,
        search,
        screen.getByTestId('model-pill'),
        screen.getByTestId('send-control'),
      ]
      const bounds = () =>
        stable.map((element) => element.getBoundingClientRect().toJSON())
      const before = bounds()
      expect(plugins.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        access.right
      )
      expect(search.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        plugins.getBoundingClientRect().right
      )
      expect(active.left).toBeGreaterThanOrEqual(
        search.getBoundingClientRect().right
      )
      expect(active.top).toBeLessThan(access.bottom)
      const model = screen.getByTestId('model-pill').getBoundingClientRect()
      const send = screen.getByTestId('send-control').getBoundingClientRect()
      expect(model.left >= active.right || model.top >= active.bottom).toBe(
        true
      )
      expect(send.left).toBeGreaterThanOrEqual(model.right)
      expect(send.right).toBeLessThanOrEqual(
        toolbar.getBoundingClientRect().right
      )
      expectNoHorizontalOverflow(toolbar)
      expect(
        screen.getByTestId('chat-input').getBoundingClientRect().bottom
      ).toBeLessThanOrEqual(active.top)
      fireEvent.click(plan)
      await settle()
      expect(bounds()).toEqual(before)
      useMCPServers.setState({ mcpServers: previousServers })
    }
  )

  it('uses the last confirmed permissions on New Chat and keeps Plan on its original chat', async () => {
    useAgentMode.setState({
      defaultApprovalMode: undefined,
      approvalModes: {},
      planModes: {},
    })
    const thread = 'permission-test'
    useAgentMode.getState().setPlanMode(thread, true)
    const chat = withTranslations(<ChatInput mode="agent" threadId={thread} />)
    const view = render(chat)
    const pick = async (current: string, next: RegExp) => {
      fireEvent.keyDown(await screen.findByRole('button', { name: current }), {
        key: 'Enter',
      })
      fireEvent.keyDown(await screen.findByRole('menuitem', { name: next }), {
        key: 'Enter',
      })
    }
    await pick('Manual', /Auto/)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(useAgentMode.getState().defaultApprovalMode).toBeUndefined()
    await pick('Manual', /Auto/)
    fireEvent.click(await screen.findByRole('button', { name: 'I understand' }))
    await screen.findByRole('button', { name: 'Auto' })
    view.rerender(
      withTranslations(<ChatInput mode="agent" composerKey="pi-agent-home" />)
    )
    expect(screen.queryByRole('button', { name: 'Exit Plan' })).toBeNull()
    await pick('Auto', /Manual/)
    await screen.findByRole('button', { name: 'Manual' })
    view.rerender(chat)
    expect(screen.getByRole('button', { name: 'Exit Plan' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Auto' })).toBeVisible()
  })

  it('keeps the start input in place when a project is selected', async () => {
    await page.viewport(1920, 900)
    setFontSize('16px')
    const frame = (inProject: boolean) =>
      withTranslations(
        <div className="mx-auto w-4/6">
          <TaskComposer
            project={
              inProject
                ? { id: 'start', name: 'Start', updated_at: 0 }
                : undefined
            }
          />
        </div>
      )
    const view = render(frame(false))
    const bounds = () =>
      screen.getByTestId('chat-input').getBoundingClientRect().toJSON()
    await settle()
    const initial = bounds()
    view.rerender(frame(true))
    await settle()
    expect(bounds()).toEqual(initial)
  })

  it.each(cases)(
    '$width / $fontSize / $theme',
    async ({ width, fontSize, theme }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      setTheme(theme)
      motionPrefs.reduced = true
      renderComposer(width)
      await settle()

      const composer = screen
        .getByTestId('chat-input')
        .closest<HTMLElement>('.border-input')!
      const attach = screen.getByTestId('composer-attach')
      const access = screen.getByRole('button', { name: 'Auto' })
      const pill = screen.getByTestId('model-pill')

      // An empty composer has no Send, and nothing spills sideways.
      expect(screen.queryByTestId('send-control')).toBeNull()
      expectNoHorizontalOverflow(composer)
      // The paperclip is the regular round 28px action.
      const a = attach.getBoundingClientRect()
      expect(a.width).toBeCloseTo(28, 0)
      expect(a.height).toBeCloseTo(28, 0)
      // The access label reads in full on one line, compact composer too.
      expectOneLine(access.querySelector('span')!)
      expect(access.getBoundingClientRect().right).toBeLessThanOrEqual(
        composer.getBoundingClientRect().right
      )
      const pillBefore = pill.getBoundingClientRect()

      await typeMessage('Hello there')
      await settle()
      await nextFrames()

      // Send sits at the right edge, whole and round, and the pill moved
      // aside by exactly its slot.
      const control = screen.getByTestId('send-control')
      const send = control.querySelector('button')!
      const s = send.getBoundingClientRect()
      const c = composer.getBoundingClientRect()
      expect(s.width).toBeCloseTo(28, 0)
      expect(s.height).toBeCloseTo(28, 0)
      expect(s.right).toBeLessThanOrEqual(c.right)
      expect(s.left).toBeGreaterThanOrEqual(pill.getBoundingClientRect().right)
      const slot =
        control.getBoundingClientRect().width +
        parseFloat(getComputedStyle(control).marginLeft)
      expect(pillBefore.left - pill.getBoundingClientRect().left).toBeCloseTo(
        slot,
        0
      )
      // Settled, the wrapper no longer clips: a focus ring shows whole.
      expect(getComputedStyle(control).overflow).toBe('visible')
      expectNoHorizontalOverflow(composer)
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width)

      // Emptied again, Send leaves and the pill returns.
      await typeMessage('')
      await settle()
      await nextFrames()
      expect(screen.queryByTestId('send-control')).toBeNull()
      expect(pill.getBoundingClientRect().left).toBeCloseTo(pillBefore.left, 0)
    }
  )

  // QA on 2.2.21: the New Chat composer at a 1024 px window, and the one
  // beside open Run settings at 1228 px, folded the pill down to its mark with
  // most of the toolbar empty. The widths are the composer's own there.
  it.each(
    [
      { viewport: 1024, composer: 560 },
      { viewport: 1228, composer: 531 },
    ].flatMap((size) =>
      ['16px', XL_FONT_SIZE].map((fontSize) => ({ ...size, fontSize }))
    )
  )(
    'names the model while the toolbar has room: $composer px composer / $fontSize',
    async ({ viewport, composer: width, fontSize }) => {
      await page.viewport(viewport, 800)
      setFontSize(fontSize)
      motionPrefs.reduced = true
      render(
        withTranslations(
          <div className="app-shell">
            <div style={{ width }}>
              <ChatInput />
            </div>
          </div>
        )
      )
      await settle()

      const composer = screen
        .getByTestId('chat-input')
        .closest<HTMLElement>('.border-input')!
      const pill = screen.getByTestId('model-pill')
      const access = screen.getByRole('button', { name: 'Auto' })

      expect(pill).toHaveAttribute('data-compact', 'false')
      expect(pill).toHaveTextContent('Qwen3.5 35B A3B Instruct')
      expect(pill.getBoundingClientRect().width).toBeCloseTo(168, 0)
      expect(access.getBoundingClientRect().right).toBeLessThanOrEqual(
        pill.getBoundingClientRect().left
      )
      expectNoHorizontalOverflow(composer)
    }
  )

  it('folds the pill down only when the full pill would not fit', async () => {
    await page.viewport(360, 800)
    motionPrefs.reduced = true
    renderComposer(360)
    await settle()

    const pill = screen.getByTestId('model-pill')
    const access = screen.getByRole('button', { name: 'Auto' })
    expect(pill).toHaveAttribute('data-compact', 'true')
    // Unfolding would push the pill 88 px into the controls on its left.
    expect(
      pill.getBoundingClientRect().left - access.getBoundingClientRect().right
    ).toBeLessThan(88)
  })

  it('folds and unfolds the pill as the composer narrows and widens', async () => {
    await page.viewport(1024, 800)
    motionPrefs.reduced = true
    render(
      withTranslations(
        <div className="app-shell">
          <div data-testid="composer-column" style={{ width: 560 }}>
            <ChatInput />
          </div>
        </div>
      )
    )
    await settle()
    const column = screen.getByTestId('composer-column')
    const pill = screen.getByTestId('model-pill')
    const resizeTo = async (width: number) => {
      column.style.width = `${width}px`
      await nextFrames()
      await nextFrames()
    }

    expect(pill).toHaveAttribute('data-compact', 'false')
    await resizeTo(300)
    expect(pill).toHaveAttribute('data-compact', 'true')
    await resizeTo(560)
    expect(pill).toHaveAttribute('data-compact', 'false')
    expect(pill.getBoundingClientRect().width).toBeCloseTo(168, 0)
  })

  it('grows Send in from nothing over a quarter second', async () => {
    renderComposer(1280)
    await settle()

    await typeMessage('Hello there')
    await nextFrames()
    const control = screen.getByTestId('send-control')
    const early = control.getBoundingClientRect().width
    expect(early).toBeLessThan(32)
    expect(getComputedStyle(control).overflow).toBe('hidden')

    await wait(400)
    // The 28 px circle and the 6 px its 40 px click target reaches past it.
    expect(control.getBoundingClientRect().width).toBeCloseTo(34, 0)
    expect(getComputedStyle(control).overflow).toBe('visible')
  })

  it('shows Send at full size at once with reduced motion', async () => {
    motionPrefs.reduced = true
    renderComposer(1280)
    await settle()

    await typeMessage('Hello there')
    await nextFrames()
    expect(
      screen.getByTestId('send-control').getBoundingClientRect().width
    ).toBeCloseTo(34, 0)
  })
})
