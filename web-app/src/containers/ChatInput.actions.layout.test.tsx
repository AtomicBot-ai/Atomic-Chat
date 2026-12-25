/**
 * The composer's action row as one system (design review D3) and at large
 * type (D4), measured in Chromium with the real tools menu, web-search globe,
 * microphone and model pill.
 *
 * D3: every icon action is drawn at the dense 28 px scale but takes clicks on
 * a 36 px box (Send: 40 px), neighbours sit 8 px apart, Tab walks the row in
 * the order it reads, and keyboard focus shows a ring that nothing clips.
 * D4: at Medium and Extra Large, at 1024 and 1280 px, with the sidebar open
 * and closed, Send and the model pill stay on screen and no control overlaps
 * another.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { page, userEvent } from '@vitest/browser/context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ChatInput from './ChatInput'
import { AgentWorkspaceLayout } from './AgentWorkspaceLayout'
import { ArtifactTrigger } from './ArtifactPanel'
import { useConversationLayout } from '@/stores/conversation-layout-store'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useMessages } from '@/hooks/useMessages'
import { convertUIMessageToThreadMessage } from '@/lib/messages'
import { ChatThreadLayout } from '@/components/ChatThreadLayout'
import { MessageItem } from './MessageItem'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { ChatStart } from '@/components/ConversationHome'
import { Route as AgentTaskRoute } from '@/routes/agent/$threadId'
import { localStorageKey } from '@/constants/localStorage'
import { historyFromEntries, reducePiEvent } from '@/lib/pi/protocol'
import { promptWithFiles } from '@/lib/pi/attachments'
import { useChatAttachments } from '@/hooks/useChatAttachments'
import { emptyView, usePiStore } from '@/stores/pi-agent-store'
import { attachPi, callPi } from '@/services/pi-agent/tauri'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useAppState } from '@/hooks/useAppState'
import { useMCPServers } from '@/hooks/useMCPServers'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useVoiceInput } from '@/hooks/useVoiceInput'
import { usePrompt } from '@/hooks/usePrompt'
import { useThreads } from '@/hooks/useThreads'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import i18n from '@/i18n/setup'
import type { ModelsService } from '@/services/models/types'
import { seedServiceHub } from '@/test/service-hub'
import {
  DEFAULT_FONT_SIZE,
  expectNoHorizontalOverflow,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
  XL_FONT_SIZE,
} from '@/test/layout'

// The microphone is a platform feature; on here so the real toggle renders.
vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    ...actual,
    PlatformFeatures: { ...actual.PlatformFeatures, voiceInput: true, systemIntegrations: true },
  }
})
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: vi.fn() }),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/hooks/useTools', () => ({ useTools: vi.fn() }))
vi.mock('@/services/agent/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/agent/tauri')>()),
  resolveAgentWorkspaceRoot: async () => ({
    path: '/workspace',
    name: 'workspace',
    rootId: 'root',
  }),
  listAgentWorkspace: async () => [],
}))
vi.mock('@/services/pi-agent/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/pi-agent/tauri')>()),
  attachPi: vi.fn().mockResolvedValue(false),
  callPi: vi.fn().mockResolvedValue({}),
}))
vi.mock('@/hooks/useAgentSkills', () => ({
  useAgentSkills: () => ({ skills: [], loading: false, setEnabled: vi.fn() }),
}))
vi.mock('@/hooks/useMCPServerStatuses', () => ({
  useMCPServerStatuses: () => ({ statusByName: new Map() }),
}))
vi.mock('@/containers/chatInput/useTauriDragDrop', () => ({
  useTauriDragDrop: vi.fn(),
}))
vi.mock('@/lib/extension', () => ({
  ExtensionManager: { getInstance: () => ({ get: () => undefined }) },
}))
vi.mock('@/stores/provider-registry-store', () => ({
  isKnownProvider: () => false,
  useProviderRegistryStore: {
    getState: () => ({ hasInitialized: true, providers: [] }),
  },
}))
vi.mock('./ModelPickerDownloads', () => ({
  HuggingFaceAction: () => null,
  ModelPickerEmptyState: () => null,
}))
vi.mock('./dialogs/AddCloudProviderDialog', () => ({
  AddCloudProviderDialog: () => null,
}))
vi.mock('@/containers/ReplyModelGate', () => ({ ReplyModelGate: () => null }))
vi.mock('@/components/TokenCounter', () => ({ TokenCounter: () => null }))

/** A connected cloud model that takes tools: the whole row is on show. */
const cloudModel = {
  id: 'gpt-4.1-mini',
  capabilities: ['completion', 'tools'],
  settings: {},
} as unknown as Model
const cloudProvider = {
  provider: 'openai',
  active: true,
  api_key: 'sk-test',
  models: [cloudModel],
  settings: [
    {
      key: 'api-key',
      title: 'API key',
      description: '',
      controller_type: 'input',
      controller_props: { value: 'sk-test' },
    },
  ],
} as unknown as ModelProvider

beforeEach(() => {
  seedServiceHub({
    models: {
      getActiveModels: vi.fn().mockResolvedValue([]),
    } as unknown as ModelsService,
  })
  useThreads.setState({ currentThreadId: undefined })
  usePrompt.setState({ prompt: '' })
  useAppState.setState({ tools: [] })
  useToolAvailable.setState({
    defaultMutedServers: [],
    defaultDisabledTools: [],
  })
  useMCPServers.setState({
    mcpServers: { exa: { command: '', args: [], env: {}, active: false } },
  })
  useModelProvider.setState({
    providers: [cloudProvider],
    selectedProvider: 'openai',
    selectedModel: cloudModel,
  })
})

afterEach(async () => {
  await page.viewport(1280, 800)
  await i18n.changeLanguage('en')
})

/** The chat column beside a 304 px sidebar (open) or on its own (closed). */
async function renderComposer(
  sidebarOpen: boolean,
  mode: 'chat' | 'agent' = 'chat'
) {
  render(
    withTranslations(
      <div className="app-shell flex h-screen w-screen">
        {sidebarOpen && <aside className="w-76 shrink-0" />}
        <main className="flex min-w-0 flex-1 flex-col justify-end px-4 pb-4">
          <ChatInput mode={mode} />
        </main>
      </div>
    )
  )
  await act(async () => {
    await settle()
  })
  await act(async () => {
    fireEvent.change(screen.getByTestId('chat-input'), {
      target: { value: 'Reply exactly RC234_CHOICE' },
    })
  })
  await act(async () => {
    await settle()
  })
}

const toolbar = () => screen.getByTestId('composer-toolbar')
const pillShell = () => screen.getByTestId('model-picker-pill-shell')
const sendButton = () =>
  screen.getByTestId('send-control').querySelector('button')!

/** The controls a user aims at, as boxes: the pill counts as one. */
function actions(): HTMLElement[] {
  const pill = pillShell()
  const buttons = [
    ...toolbar().querySelectorAll<HTMLElement>('button, [tabindex="0"]'),
  ].filter((el) => {
    if (pill.contains(el)) return false
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  })
  return [...buttons, pill].sort(
    (a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left
  )
}

function name(el: Element): string {
  return (
    el.getAttribute('aria-label') ??
    el.getAttribute('data-testid') ??
    el.textContent?.trim() ??
    el.tagName
  )
}

function expectInViewport(el: Element) {
  const box = el.getBoundingClientRect()
  expect(box.left, `${name(el)} left`).toBeGreaterThanOrEqual(-0.5)
  expect(box.top, `${name(el)} top`).toBeGreaterThanOrEqual(-0.5)
  expect(box.right, `${name(el)} right`).toBeLessThanOrEqual(
    window.innerWidth + 0.5
  )
  expect(box.bottom, `${name(el)} bottom`).toBeLessThanOrEqual(
    window.innerHeight + 0.5
  )
}

/** No ancestor that clips cuts into `el` grown by `reach` px on every side. */
function expectUnclipped(el: HTMLElement, reach = 0) {
  const box = el.getBoundingClientRect()
  for (
    let parent = el.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent)
    const clipsX = style.overflowX !== 'visible'
    const clipsY = style.overflowY !== 'visible'
    if (!clipsX && !clipsY) continue
    const outer = parent.getBoundingClientRect()
    const left = outer.left + parent.clientLeft
    const top = outer.top + parent.clientTop
    const right = left + parent.clientWidth
    const bottom = top + parent.clientHeight
    const cut =
      (clipsX &&
        (box.left - reach < left - 0.5 || box.right + reach > right + 0.5)) ||
      (clipsY &&
        (box.top - reach < top - 0.5 || box.bottom + reach > bottom + 0.5))
    if (cut) {
      expect.fail(
        `${name(el)} (${reach} px around it) is clipped by <${parent.tagName.toLowerCase()} class="${parent.className}">`
      )
    }
  }
}

/** Top-level commas only: a colour like `oklab(… / 0.5)` holds its own. */
function shadows(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) {
      out.push(value.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(value.slice(start).trim())
  return out
}

/** The focus ring `el` draws now: its width, and whether it is drawn inside. */
function focusRing(el: Element): { spread: number; inset: boolean } | null {
  const style = getComputedStyle(el)
  let ring: { spread: number; inset: boolean } | null = null
  if (style.boxShadow !== 'none') {
    for (const shadow of shadows(style.boxShadow)) {
      if (/rgba\(0, 0, 0, 0\)|\/ 0\)|transparent/.test(shadow)) continue
      const lengths = [...shadow.matchAll(/(-?[\d.]+)px/g)].map((m) =>
        parseFloat(m[1])
      )
      const spread = lengths[3] ?? 0
      if (spread < 1) continue
      if (!ring || spread > ring.spread) {
        ring = { spread, inset: /\binset\b/.test(shadow) }
      }
    }
  }
  if (!ring && style.outlineStyle !== 'none') {
    const width = parseFloat(style.outlineWidth) || 0
    if (width >= 1) {
      ring = {
        spread: width + Math.max(0, parseFloat(style.outlineOffset) || 0),
        inset: false,
      }
    }
  }
  return ring
}

const sizes = [1024, 1280].flatMap((width) =>
  [DEFAULT_FONT_SIZE, XL_FONT_SIZE].flatMap((fontSize) =>
    [true, false].map((sidebarOpen) => ({ width, fontSize, sidebarOpen }))
  )
)

describe('Composer actions (Chromium)', () => {
  it('docks the question in the composer slot and restores its draft when the request ends', async () => {
    const id = 'question-composer'
    const thread = {
      id,
      title: 'Question',
      updated: 0,
      metadata: { kind: 'agent', agent: { cwd: '/workspace' } },
    }
    useThreads.setState({ threads: { [id]: thread } })
    usePiStore.setState({
      threads: { [id]: { ...emptyView, historyLoaded: true } },
    })
    vi.spyOn(AgentTaskRoute, 'useParams').mockReturnValue({ threadId: id })
    const Task = AgentTaskRoute.options.component!
    render(
      withTranslations(
        <div className="flex h-screen">
          <Task />
        </div>
      )
    )
    await vi.waitFor(() => expect(attachPi).toHaveBeenCalled())
    await act(settle)
    const editor = screen.getByRole('textbox')
    await userEvent.fill(editor, 'Keep this draft')
    await act(async () => {
      usePiStore.setState({
        threads: {
          [id]: {
            ...emptyView,
            streaming: true,
            dialogs: [
              {
                id: 'ask',
                method: 'input',
                title: 'atomic-chat-questions-v1',
                awaitingInput: true,
                placeholder: JSON.stringify([
                  {
                    question: 'Which platform?',
                    options: ['Browser', 'Desktop'],
                  },
                ]),
              },
            ],
          },
        },
      })
      await settle()
    })
    const form = screen.getByRole('form', {
      name: i18n.t('chat:pi.inputRequired'),
    })
    const history = screen.getByRole('log')
    expect(history.contains(form)).toBe(false)
    expect(form.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      history.getBoundingClientRect().bottom - 1
    )
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(form.contains(screen.getByRole('textbox'))).toBe(true)
    expect(form.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
    expect(form.querySelector('button[title="Stop"]')).not.toBeNull()
    await act(async () => {
      usePiStore.setState({ threads: { [id]: emptyView } })
      await settle()
    })
    expect(screen.getByRole('textbox')).toHaveValue('Keep this draft')
  })

  async function renderAgentTask(id: string) {
    const thread = {
      id,
      title: 'Review',
      updated: 0,
      metadata: { kind: 'agent', agent: { cwd: '/workspace' } },
    }
    useThreads.setState({ threads: { [id]: thread } })
    usePiStore.setState({
      threads: { [id]: { ...emptyView, historyLoaded: true } },
    })
    vi.spyOn(AgentTaskRoute, 'useParams').mockReturnValue({ threadId: id })
    const Task = AgentTaskRoute.options.component!
    render(
      withTranslations(
        <div className="flex h-screen">
          <Task />
        </div>
      )
    )
    await vi.waitFor(() => expect(attachPi).toHaveBeenCalled())
    await act(settle)
    return thread
  }

  it.each([1024, 1280])(
    'shows sent attachments in External and reuses the message preview at %i px',
    async (width) => {
      await page.viewport(width, 800)
      setFontSize(width === 1024 ? XL_FONT_SIZE : DEFAULT_FONT_SIZE)
      setTheme(width === 1024 ? 'dark' : 'light')
      const id = 'agent-attachments-' + width
      await renderAgentTask(id)
      const name = 'AGENTS.md'
      const inlineContent = 'Saved task input'
      const file = {
        name,
        inlineContent,
        url: '',
        type: 'file',
        mediaType: 'text/plain',
      }
      const photo = {
        type: 'file',
        name: 'screen.png',
        mediaType: 'image/png',
        url: 'data:image/png;base64,AA==',
      }
      const files = [file, photo]
      act(() => {
        useThreads.setState({ currentThreadId: id })
        useChatAttachments
          .getState()
          .setAttachments(id, [
            { type: 'document', name, fileType: 'md', inlineContent, size: 16 },
          ])
      })
      await act(settle)
      const chip = screen.getByRole('button', { name })
      const icon = chip.querySelector('svg')!
      expect(icon.getBoundingClientRect().height).toBe(24)
      expect(chip).toHaveTextContent('MD · 16 B')
      expectNoHorizontalOverflow(chip)
      fireEvent.click(
        screen.getByRole('button', { name: 'Open files sidebar' })
      )
      await act(settle)
      const panel = screen.getByRole('complementary', { name: 'Project Files' })
      expect(within(panel).queryByRole('button', { name })).toBeNull()
      act(() => {
        useChatAttachments.getState().clearAttachments(id)
        usePiStore.setState({
          threads: {
            [id]: {
              ...emptyView,
              historyLoaded: true,
              starting: true,
              pendingPrompt: { text: 'Review', files },
            },
          },
        })
      })
      await act(settle)
      const external = within(panel).getByText('External').closest('section')!
      const row = within(external).getByRole('button', { name })
      expect(
        within(external).getByRole('button', { name: photo.name })
      ).toBeVisible()
      expectNoHorizontalOverflow(panel)
      fireEvent.click(row)
      expect(await screen.findByText(inlineContent)).toBeVisible()
      const messages = historyFromEntries([
        {
          type: 'message',
          id: 'saved',
          message: {
            role: 'user',
            timestamp: 10,
            content: [
              { type: 'text', text: promptWithFiles('Review', files) },
              { type: 'image', data: 'AA==', mimeType: photo.mediaType },
            ],
          },
        },
      ])
      act(() =>
        usePiStore.setState({
          threads: { [id]: { ...emptyView, historyLoaded: true, messages } },
        })
      )
      await act(settle)
      expect(
        within(panel).getByRole('button', { name, current: true })
      ).toBeVisible()
      expect(
        within(panel).getByRole('button', { name: photo.name })
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole('button', { name: /AGENTS\.md.*Attached/i })
      )
      expect(screen.getAllByRole('tab', { name })).toHaveLength(1)
      expect(useAgentMode.getState().workspaces[id].externalRoots).toHaveLength(
        0
      )
    }
  )

  it.each([360, 540, 1024, 1280])(
    'keeps the Agent draft clear of delivery options and Stop at %i px',
    async (width) => {
      await page.viewport(width, 720)
      await i18n.changeLanguage('ru')
      setFontSize(XL_FONT_SIZE)
      const id = 'agent-layout-' + width
      await renderAgentTask(id)
      const input = screen.getByTestId('chat-input')
      const field = input.closest<HTMLElement>('.home-field')!
      expect(field.getBoundingClientRect().height).toBe(48)
      await act(async () => {
        useAgentMode.getState().setPlanMode(id, true)
        usePiStore.setState({
          threads: {
            [id]: {
              ...emptyView,
              historyLoaded: true,
              streaming: true,
              context: { tokens: 2048, contextWindow: 8192 },
            },
          },
        })
        await settle()
      })
      await userEvent.fill(input, 'Next step?')
      await act(settle)
      const options = screen.getByRole('button', {
        name: i18n.t('chat:pi.sendOptions'),
      })
      const stop = screen.getByRole('button', { name: i18n.t('common:stop') })
      const bounds = (el: Element) => el.getBoundingClientRect()
      expect(bounds(input).right).toBeLessThanOrEqual(bounds(options).left)
      expect(bounds(options).right).toBeLessThanOrEqual(bounds(stop).left)
      expect(bounds(stop).right).toBeLessThanOrEqual(bounds(field).right)
      expectInViewport(stop)
      expectInViewport(toolbar())
      expectNoHorizontalOverflow(toolbar())
      expect(toolbar().querySelector('.composer-chip:disabled')).toBeVisible()
      await userEvent.click(options)
      await act(settle)
      const menu = screen.getByRole('menu')
      expectInViewport(menu)
      expect(menu).toHaveTextContent(i18n.t('chat:pi.steer'))
      expect(menu).toHaveTextContent(i18n.t('chat:pi.follow_up'))
      await userEvent.keyboard('{Escape}')
      expect(input).toHaveValue('Next step?')
    }
  )

  it('keeps the streamed reply mounted when Pi saves the transcript', async () => {
    const id = 'settled-task'
    await renderAgentTask(id)
    const prompt = { role: 'user', timestamp: 10, content: 'Count the files' }
    const reply = {
      role: 'assistant',
      timestamp: 20,
      content: 'Found three files.',
    }
    const live = reducePiEvent(
      reducePiEvent([], { type: 'message_end', message: prompt }),
      { type: 'message_end', message: reply }
    )
    const show = async (messages: typeof live, streaming: boolean) => {
      await act(async () => {
        usePiStore.setState({
          threads: {
            [id]: { ...emptyView, historyLoaded: true, messages, streaming },
          },
        })
      })
      await act(settle)
    }
    await show(live, true)
    const answer = screen.getByText(reply.content)
    const top = answer.getBoundingClientRect().top
    await show(live, false)
    await show(
      historyFromEntries([
        { type: 'message', id: 'stored-user', message: prompt },
        { type: 'message', id: 'stored-reply', message: reply },
      ]),
      false
    )
    expect(screen.getByText(reply.content)).toBe(answer)
    expect(answer.getBoundingClientRect().top).toBeCloseTo(top, 0)
  })

  it.each([1024, 1280])(
    'offers import after a saved live reply but not a restored reply at %i px',
    async (width) => {
      await page.viewport(width, 800)
      setFontSize(width === 1024 ? XL_FONT_SIZE : DEFAULT_FONT_SIZE)
      setTheme(width === 1024 ? 'dark' : 'light')
      localStorage.removeItem(localStorageKey.agentHistoryPromptShown)
      const id = 'agent-history-' + width
      await renderAgentTask(id)
      const messages = historyFromEntries([
        { type: 'message', id: 'user', message: { role: 'user', timestamp: 1, content: 'Hello' } },
        { type: 'message', id: 'reply', message: { role: 'assistant', timestamp: 2, content: 'Hi!' } },
      ])
      const show = async (interactiveReply?: 'settled', saving = false) => {
        await act(async () => {
          usePiStore.setState({
            threads: {
              [id]: { ...emptyView, historyLoaded: true, messages, interactiveReply, saving },
            },
          })
          await settle()
        })
      }
      await show()
      expect(screen.queryByRole('dialog')).toBeNull()
      await show('settled', true)
      expect(screen.queryByRole('dialog')).toBeNull()
      await show('settled')
      const dialog = await screen.findByRole('dialog', { name: 'Import chats from other agents?' })
      await act(settle)
      expectNoHorizontalOverflow(dialog)
      for (const agent of ['Codex', 'Claude Code', 'Pi', 'GitHub Copilot CLI']) {
        const button = within(dialog).getByRole('button', { name: `Choose chats from ${agent}` })
        expectNoHorizontalOverflow(button)
      }
      await act(async () => {
        await userEvent.keyboard('{Escape}')
      })
      await act(settle)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByText('Hi!')).toBeVisible()
      localStorage.removeItem(localStorageKey.agentHistoryPromptShown)
    }
  )

  it('keeps the task composer in place and sends Enter as a clarification while running', async () => {
    const id = 'streaming-task'
    const thread = await renderAgentTask(id)
    expect(
      screen.queryByRole('group', { name: i18n.t('chat:pi.mode') })
    ).toBeNull()
    // On desktop the task title belongs to the active tab only.
    expect(screen.getByRole('button', { name: thread.title })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.queryByRole('heading', { name: thread.title })).toBeNull()
    const history = screen.getByRole('log')
    const files = screen.getByRole('button', { name: 'Open files sidebar' })
    const header = screen.getByRole('button', { name: thread.title }).closest('[data-page-header]')!
    expect(files.getBoundingClientRect().top).toBeGreaterThan(header.getBoundingClientRect().bottom)
    expect(files.getBoundingClientRect().bottom).toBeLessThanOrEqual(history.getBoundingClientRect().top)
    const idleHeight = history.getBoundingClientRect().height
    const editor = screen.getByRole('textbox') as HTMLTextAreaElement
    const row = editor.parentElement!
    const contentLeft =
      row.getBoundingClientRect().left +
      parseFloat(getComputedStyle(row).paddingLeft)
    expect(editor.getBoundingClientRect().left).toBeCloseTo(contentLeft, 0)
    await act(async () => {
      usePiStore.setState({
        threads: {
          [id]: {
            ...emptyView,
            starting: true,
            pendingPrompt: { text: 'Count the files' },
          },
        },
      })
    })
    expect(history).toHaveTextContent('Count the files')
    expect(history).toHaveTextContent('Working')
    await userEvent.fill(editor, 'Please focus')
    await userEvent.keyboard('{Enter}')
    expect(editor.value).toBe('Please focus')
    expect(callPi).not.toHaveBeenCalled()
    await act(async () => {
      usePiStore.setState({
        threads: {
          [id]: {
            ...emptyView,
            streaming: true,
            messages: [
              { id: 'first-token-pending', role: 'assistant', parts: [] },
            ],
          },
        },
      })
      await settle()
    })
    expect(history).toHaveTextContent('Working')
    expect(history.getBoundingClientRect().height).toBeCloseTo(idleHeight, 0)
    expect(
      screen.queryByRole('combobox', { name: 'Message delivery' })
    ).toBeNull()
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    expect(editor.value).toBe('Please focus\n')
    expect(callPi).not.toHaveBeenCalled()
    await userEvent.keyboard('on tests{Enter}')
    await vi.waitFor(() =>
      expect(callPi).toHaveBeenCalledWith(id, 'steer', {
        message: 'Please focus\non tests',
        images: [],
      })
    )
    expect(editor.value).toBe('')
    expect(history).toHaveTextContent('On the next step')
    await userEvent.fill(editor, 'Review the next file')
    await userEvent.click(screen.getByRole('button', { name: 'Send options' }))
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'After the response' })
    )
    await vi.waitFor(() =>
      expect(callPi).toHaveBeenCalledWith(id, 'follow_up', {
        message: 'Review the next file',
        images: [],
      })
    )
    expect(history).toHaveTextContent('After the response')
    expect(history).toContainElement(
      screen.getByRole('button', { name: 'Clear queue' })
    )
    await act(async () =>
      usePiStore.setState((s) => ({
        threads: {
          [id]: {
            ...s.threads[id],
            failures: [{ afterUser: 0, text: 'Session interrupted' }],
          },
        },
      }))
    )
    expect(history).toContainElement(screen.getByRole('alert'))
    expect(editor.parentElement).not.toContainElement(screen.getByRole('alert'))
  })
  it.each(sizes)(
    'D4: $width px / $fontSize / sidebar open $sidebarOpen: Send and the pill on screen, nothing overlaps',
    async ({ width, fontSize, sidebarOpen }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      await renderComposer(sidebarOpen)

      const send = sendButton()
      const pill = pillShell()
      expect(send).toHaveAccessibleName('Send Message')
      expectInViewport(send)
      expectInViewport(pill)

      const row = actions()
      // Paperclip, access menu, tools, web search, pill, microphone, Send.
      expect(row.map(name)).toEqual([
        'Attach files',
        'Auto',
        'Tools',
        expect.stringMatching(/web search/i),
        'model-picker-pill-shell',
        expect.stringMatching(/voice|dictat|microphone/i),
        'Send Message',
      ])
      for (const [i, el] of row.entries()) {
        expectInViewport(el)
        expectUnclipped(el)
        const next = row[i + 1]
        if (!next) continue
        // Strictly left to right, 8 px apart at least: no two overlap.
        const gap =
          next.getBoundingClientRect().left - el.getBoundingClientRect().right
        expect(gap, `${name(el)} → ${name(next)}`).toBeGreaterThanOrEqual(7.5)
      }
      expectNoHorizontalOverflow(
        document.querySelector<HTMLElement>('[data-composer-anchor]')!
      )
    }
  )

  // A long access label at the largest type and the narrowest column: the
  // pill folds before anything collides.
  it('D4: Russian labels at Extra Large in a 1024 px window with the sidebar open', async () => {
    await i18n.changeLanguage('ru')
    await page.viewport(1024, 800)
    setFontSize(XL_FONT_SIZE)
    await renderComposer(true)

    const row = actions()
    expect(row).toHaveLength(7)
    for (const [i, el] of row.entries()) {
      expectInViewport(el)
      expectUnclipped(el)
      const next = row[i + 1]
      if (next) {
        expect(
          next.getBoundingClientRect().left - el.getBoundingClientRect().right,
          `${name(el)} → ${name(next)}`
        ).toBeGreaterThanOrEqual(7.5)
      }
    }
    expectNoHorizontalOverflow(
      document.querySelector<HTMLElement>('[data-composer-anchor]')!
    )
  })

  it.each([DEFAULT_FONT_SIZE, XL_FONT_SIZE])(
    'D3: one 28 px icon action with a 36 px target, 8 px apart; Send 40 px / %s',
    async (fontSize) => {
      await page.viewport(1280, 800)
      setFontSize(fontSize)
      await renderComposer(false)

      const icons = [...toolbar().querySelectorAll<HTMLElement>('.hit-area-36')]
      // Paperclip, tools, web search, microphone.
      expect(icons).toHaveLength(4)
      for (const icon of icons) {
        const box = icon.getBoundingClientRect()
        if (name(icon) === 'Tools') {
          expect(icon).toHaveTextContent(/\d+$/)
          expect(box.width).toBeGreaterThan(28)
        } else expect(box.width, name(icon)).toBeCloseTo(28, 0)
        expect(box.height, name(icon)).toBeCloseTo(28, 0)
        expect(icon).toHaveAttribute('data-variant', 'ghost')
        const target = getComputedStyle(icon, '::after')
        expect(parseFloat(target.width), name(icon)).toBeCloseTo(Math.max(36, box.width), 0)
        expect(parseFloat(target.height), name(icon)).toBeCloseTo(36, 0)
      }

      const send = sendButton()
      const s = send.getBoundingClientRect()
      expect(s.width).toBeCloseTo(28, 0)
      expect(parseFloat(getComputedStyle(send, '::after').width)).toBeCloseTo(
        40,
        0
      )
      expect(parseFloat(getComputedStyle(send, '::after').height)).toBeCloseTo(
        40,
        0
      )

      // 8 px between neighbours inside each cluster.
      const row = actions()
      const at = (label: string | RegExp) =>
        row.find((el) =>
          typeof label === 'string' ? name(el) === label : label.test(name(el))
        )!
      const gap = (a: Element, b: Element) =>
        b.getBoundingClientRect().left - a.getBoundingClientRect().right
      expect(gap(at('Attach files'), at('Auto'))).toBeCloseTo(8, 0)
      expect(gap(at('Auto'), at('Tools'))).toBeCloseTo(8, 0)
      expect(gap(at('Tools'), at(/web search/i))).toBeCloseTo(8, 0)
      expect(gap(pillShell(), at(/voice|dictat|microphone/i))).toBeCloseTo(8, 0)
      expect(gap(at(/voice|dictat|microphone/i), send)).toBeCloseTo(8, 0)
      // Every control in the row sits on one centre line.
      const centre = (el: Element) => {
        const box = el.getBoundingClientRect()
        return box.top + box.height / 2
      }
      for (const el of row) {
        expect(Math.abs(centre(el) - centre(send)), name(el)).toBeLessThan(1)
      }
      expectNoHorizontalOverflow(
        document.querySelector<HTMLElement>('[data-composer-anchor]')!
      )
    }
  )

  it.each([DEFAULT_FONT_SIZE, XL_FONT_SIZE])(
    'D3: Tab walks the row left to right and every stop shows an unclipped ring / %s',
    async (fontSize) => {
      await page.viewport(1280, 800)
      setFontSize(fontSize)
      await renderComposer(true)

      screen.getByTestId('chat-input').focus()
      const stops: HTMLElement[] = []
      for (let i = 0; i < 16; i++) {
        await userEvent.tab()
        const active = document.activeElement as HTMLElement | null
        if (!active || !toolbar().contains(active)) break
        // Buttons ease their ring in (`transition-all`); read it settled.
        await act(async () => {
          await settle(active)
        })
        stops.push(active)
        const ring = focusRing(active)
        expect(ring, `${name(active)} shows no focus ring`).not.toBeNull()
        expectUnclipped(active, ring!.inset ? 0 : ring!.spread)
      }

      // Paperclip, access menu, tools, globe, the pill's trigger, mic, Send
      // (the pill may add its status dot before the trigger).
      expect(stops.length).toBeGreaterThanOrEqual(7)
      expect(stops[0]).toHaveAccessibleName('Attach files')
      expect(stops.at(-1)).toBe(sendButton())
      const lefts = stops.map((el) => el.getBoundingClientRect().left)
      for (let i = 1; i < lefts.length; i++) {
        expect(
          lefts[i],
          `${name(stops[i])} after ${name(stops[i - 1])}`
        ).toBeGreaterThan(lefts[i - 1])
      }
    }
  )

  it('opens Tools from the Agent composer', async () => {
    await renderComposer(true, 'agent')
    const input = screen.getByTestId('chat-input')
    const composer = input.closest('[data-composer-anchor]')!
    const tools = screen.getByRole('button', { name: 'Tools' })
    expect(composer.contains(tools)).toBe(true)
    expect(tools).toHaveTextContent(/\d+$/)
    const buttonBox = tools.getBoundingClientRect()
    expect(buttonBox.width).toBeGreaterThanOrEqual(buttonBox.height)
    expect(
      screen.queryByRole('button', { name: /choose workspace/i })
    ).toBeNull()
    expect(input.getBoundingClientRect().width).toBeGreaterThan(150)
    await userEvent.click(tools)
    expect(await screen.findByRole('menu')).toBeVisible()
    await userEvent.keyboard('{Escape}')
  })

  it('D3: the tools button opens its menu from the keyboard and takes focus back', async () => {
    await renderComposer(false)

    const tools = screen.getByRole('button', { name: 'Tools' })
    tools.focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('menu')).toBeVisible()
    expect(tools).toHaveAttribute('aria-expanded', 'true')

    await userEvent.keyboard('{Escape}')
    await act(async () => {
      await settle()
    })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(tools)
  })

  // AC-02: with nothing selected, a Send that will load a model says which,
  // and looks like the Send it is.
  it('AC-02: names the model a send will load, at the size and weight of Send', async () => {
    const local = {
      id: 'Qwen3.5-4B-Q4_K_M',
      capabilities: ['completion'],
      settings: {},
    } as unknown as Model
    useModelProvider.setState({
      providers: [
        {
          provider: 'llamacpp-upstream',
          active: true,
          models: [local],
          settings: [],
        } as unknown as ModelProvider,
      ],
      selectedProvider: '',
      selectedModel: null,
    })
    await renderComposer(false)

    const send = sendButton()
    expect(send).toHaveAccessibleName('Send with Qwen3.5 4B')
    expect(send).toHaveAttribute('data-variant', 'default')
    const box = send.getBoundingClientRect()
    expect(box.width).toBeCloseTo(28, 0)
    expect(box.height).toBeCloseTo(28, 0)
    expectInViewport(send)
  })
})

describe('New chat prompt box', () => {
  const cases = [1280, 1024, 360].flatMap((width) =>
    [DEFAULT_FONT_SIZE, XL_FONT_SIZE].flatMap((fontSize) =>
      (['light', 'dark'] as const).map((theme) => ({ width, fontSize, theme }))
    )
  )

  it('aligns a restored mention draft on mount and follows textarea scrolling', async () => {
    useMCPServers.setState({
      mcpServers: { linear: { command: '', args: [], env: {}, active: true } },
    })
    const key = 'restored-mention'
    usePrompt.getState().setDraft(key, 'Line of text\n'.repeat(30) + '@Linear')
    render(
      withTranslations(
        <div className="chat-home chat-start">
          <ChatInput standardLayout composerKey={key} />
        </div>
      )
    )
    await act(async () => settle())
    const input = screen.getByTestId('chat-input') as HTMLTextAreaElement
    const mirror = document.querySelector<HTMLElement>(
      '.composer-connector-mirror'
    )!
    expect(mirror.clientHeight).toBe(input.clientHeight)
    expect(mirror.clientWidth).toBe(input.clientWidth)
    input.scrollTop = input.scrollHeight
    fireEvent.scroll(input)
    expect(input.scrollTop).toBeGreaterThan(0)
    expect(mirror.scrollTop).toBeCloseTo(input.scrollTop, 0)
    expect(
      mirror.querySelector('[data-connector]')!.getBoundingClientRect().bottom
    ).toBeLessThanOrEqual(input.getBoundingClientRect().bottom + 1)
  })

  it.each(cases)(
    'fits Agent, connector mentions and dictation at $width / $fontSize / $theme',
    async ({ width, fontSize, theme }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      setTheme(theme)
      useMCPServers.setState({
        mcpServers: {
          linear: { command: '', args: [], env: {}, active: true },
        },
      })
      const ownerKey = 'recording-task'
      const view = render(
        withTranslations(
          <div className="app-shell flex">
            {width >= 1024 && <aside className="w-76 shrink-0" />}
            <main className="chat-home flex min-w-0 flex-1 flex-col">
              <ChatStart agent>
                <ChatInput mode="agent" standardLayout composerKey={ownerKey} />
              </ChatStart>
            </main>
          </div>
        )
      )
      try {
        await act(async () => settle())
        const heading = screen.getByRole('heading', { level: 1 })
        expect(
          heading.querySelector('.agent-heading-accent')
        ).toHaveTextContent(/agent/i)
        expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth + 1)
        const title = heading.textContent
        const input = screen.getByTestId('chat-input') as HTMLTextAreaElement
        fireEvent.change(input, { target: { value: 'Ask @li' } })
        const option = screen.getByRole('option', { name: 'Linear' })
        expect(option.getBoundingClientRect().bottom).toBeLessThan(
          input.getBoundingClientRect().top
        )
        await userEvent.click(option)
        await act(async () => settle())
        expect(input.value).toBe('Ask @Linear ')
        const mirror = document.querySelector<HTMLElement>(
          '.composer-connector-mirror'
        )!
        expect(mirror.clientWidth).toBe(input.clientWidth)
        expect(mirror.getBoundingClientRect().left).toBeCloseTo(
          input.getBoundingClientRect().left,
          0
        )
        expect(mirror.querySelector('[data-connector="linear"]')).toBeVisible()
        expect(heading.textContent).toBe(title)
        act(() =>
          useVoiceInput.setState({
            ownerKey,
            phase: 'listening',
            interim: 'A very long provisional transcription '.repeat(5),
            anchor: { before: input.value, after: '' },
          })
        )
        await act(async () => settle())
        const bar = screen.getByTestId('voice-recording-bar')
        const cancel = screen.getByRole('button', { name: 'Discard recording' })
        const stop = screen.getByRole('button', { name: 'Stop and insert' })
        expectNoHorizontalOverflow(bar)
        expectNoHorizontalOverflow(screen.getByRole('main'))
        expect(
          bar.querySelector('.composer-voice-waveform')!.getBoundingClientRect()
            .width
        ).toBeGreaterThan(30)
        expect(cancel.getBoundingClientRect().right).toBeLessThanOrEqual(
          bar.getBoundingClientRect().right
        )
        expect(stop.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          bar.getBoundingClientRect().top
        )
      } finally {
        view.unmount()
        useVoiceInput.getState().reset()
      }
    }
  )

  it.each([360, 1024, 1280])(
    'keeps the agent actions menu in the field at %i px',
    async (width) => {
      await page.viewport(width, 800)
      setFontSize(XL_FONT_SIZE)
      render(
        withTranslations(
          <main className="app-shell chat-home flex flex-col">
            <ChatStart>
              <ChatInput standardLayout mode="agent" composerKey="new-task" />
            </ChatStart>
          </main>
        )
      )
      await act(async () => settle())
      const actions = screen.getByRole('button', { name: 'Composer actions' })
      const field = screen.getByTestId('chat-input').closest('.home-field')!
      expect(field).toContainElement(actions)
      expect(field.getBoundingClientRect().height).toBe(48)
      expectNoHorizontalOverflow(screen.getByRole('main'))
      fireEvent.keyDown(actions, { key: 'Enter' })
      const plan = await screen.findByRole('menuitemcheckbox', { name: 'Plan' })
      expect(plan).toBeVisible()
      expect(
        screen.getByRole('menuitem', { name: 'Attach files' })
      ).toBeVisible()
      expect(
        screen.getByRole('menuitemcheckbox', { name: 'Search the web' })
      ).toBeVisible()
      await userEvent.click(plan)
      const exit = await screen.findByRole('button', { name: 'Exit Plan' })
      expect(toolbar()).toContainElement(exit)
      await userEvent.click(exit)
      expect(actions).toHaveFocus()
      expect(screen.queryByRole('button', { name: 'Exit Plan' })).toBeNull()
    }
  )

  it.each(cases)(
    'aligns the greeting and keeps actions clear at $width / $fontSize / $theme',
    async ({ width, fontSize, theme }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      setTheme(theme)
      if (fontSize === XL_FONT_SIZE) await i18n.changeLanguage('ru')
      useMCPServers.setState({
        mcpServers: { exa: { command: '', args: [], env: {}, active: true } },
      })
      useAppState.setState({
        tools: [
          { name: 'search', server: 'exa', description: '', inputSchema: {} },
        ],
      })
      render(
        withTranslations(
          <div className="app-shell flex">
            {width >= 1024 && <aside className="w-76 shrink-0" />}
            <main className="chat-home flex min-w-0 flex-1 flex-col">
              <div className="h-12 shrink-0" />
              <ChatStart>
                <ChatInput standardLayout initialMessage />
              </ChatStart>
            </main>
          </div>
        )
      )
      await act(async () => settle())
      const input = screen.getByTestId('chat-input')
      const field = input.closest<HTMLElement>('.home-field')!
      const attach = screen.getByTestId('composer-attach')
      const heading = screen.getByRole('heading', { level: 1 })
      const box = (el: Element) => el.getBoundingClientRect()
      const change = async (value: string) => {
        await act(async () => {
          fireEvent.change(input, { target: { value } })
        })
        await act(async () => settle())
      }
      expect(box(field).height).toBe(48)
      expect(box(heading).left).toBeCloseTo(box(field).left, 0)
      expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth + 1)
      expect(box(attach).width).toBe(32)
      expect(box(attach).left - box(field).left).toBeCloseTo(8, 0)
      expect(box(input).left - box(attach).right).toBeCloseTo(10, 0)
      expect(box(toolbar()).top).toBeGreaterThan(box(field).bottom)
      expect(toolbar()).toContainElement(pillShell())
      expectNoHorizontalOverflow(screen.getByRole('main'))
      await change('   ')
      expect(screen.queryByTestId('send-control')).toBeNull()
      await change('Hello')
      expect(box(field).right - box(sendButton()).right).toBeCloseTo(8, 0)
      expect(box(sendButton()).width).toBe(32)
      expect(box(field).height).toBe(48)
      await change('Line one\nLine two')
      expect(box(input).bottom).toBeLessThan(box(attach).top)
      await change('Long wrapped message '.repeat(60))
      expect(box(input).bottom).toBeLessThan(box(attach).top)
      expect(box(input).height).toBeGreaterThan(100)
      expect(box(input).height).toBeLessThanOrEqual(200)
      expect(input.scrollHeight).toBeGreaterThan(input.clientHeight)
      expectNoHorizontalOverflow(screen.getByRole('main'))
      await change('')
      expect(box(field).height).toBe(48)
    }
  )
})

describe('Open chat and Add menu', () => {
  it('keeps the Effort switch, slider and dismissible Reasoning chip in sync', async () => {
    await page.viewport(1024, 720)
    useModelProvider.setState({
      selectedModel: {
        ...cloudModel,
        reasoning: { supportsThinking: true, canDisable: true },
      },
    })
    useGeneralSetting.setState({
      disableReasoning: true,
      reasoningBudget: 'high',
    })
    render(
      withTranslations(
        <div className="chat-thread">
          <ChatInput standardLayout initialMessage />
        </div>
      )
    )
    await act(async () => settle())
    const effort = screen.getByTestId('composer-effort-trigger')
    const chip = () =>
      toolbar().querySelector('[aria-label="Turn off reasoning"]')
    expect(chip()).toBeNull()
    fireEvent.click(effort)
    const toggle = await screen.findByRole('switch', { name: 'Reasoning' })
    const slider = screen.getByRole('slider')
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    expect(toggle).toBeChecked()
    expect(slider).toHaveAttribute('aria-valuetext', 'High')
    expect(chip()).toHaveTextContent('Reasoning')
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(toggle).not.toBeChecked()
    expect(chip()).toBeNull()
    fireEvent.keyDown(slider, { key: 'End' })
    expect(toggle).toBeChecked()
    const level = useGeneralSetting.getState().reasoningBudget
    fireEvent.click(toggle)
    expect(slider).toHaveAttribute('aria-valuetext', 'Off')
    expect(chip()).toBeNull()
    fireEvent.click(toggle)
    fireEvent.keyDown(toggle, { key: 'Escape' })
    await act(async () => settle())
    fireEvent.click(chip()!)
    expect(chip()).toBeNull()
    expect(useGeneralSetting.getState()).toMatchObject({
      disableReasoning: true,
      reasoningBudget: level,
    })
    expect(screen.getByTestId('composer-attach')).toHaveFocus()
    expectNoHorizontalOverflow(toolbar())
  })

  it('turns off unconditional LFM thinking from the chip and restores Low', async () => {
    await page.viewport(1024, 720)
    const model = {
      ...cloudModel,
      id: 'LiquidAI/LFM2.5-2.6B-Q4_K_M',
      displayName: 'LFM2.5 2.6B',
      reasoning: { supportsThinking: true, canDisable: false },
    }
    const local = {
      ...cloudProvider,
      provider: 'llamacpp-upstream',
      models: [model],
      settings: [],
    }
    useModelProvider.setState({
      providers: [local],
      selectedProvider: local.provider,
      selectedModel: model,
    })
    useGeneralSetting.setState({ disableReasoning: false, reasoningBudget: 'low' })
    render(withTranslations(<ChatInput standardLayout initialMessage />))
    await act(async () => settle())
    const effort = screen.getByTestId('composer-effort-trigger')
    const chip = () => screen.queryByRole('button', { name: 'Turn off reasoning' })
    expect(effort).toHaveTextContent('Low')
    expect(chip()).toBeVisible()
    fireEvent.click(chip()!.querySelector('svg:last-child')!)
    expect(chip()).toBeNull()
    expect(useGeneralSetting.getState().disableReasoning).toBe(true)
    expect(effort).toHaveAccessibleName(/Off/)
    fireEvent.click(effort)
    fireEvent.click(await screen.findByRole('switch', { name: 'Reasoning' }))
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Low')
    expect(chip()).toBeVisible()
    expectNoHorizontalOverflow(toolbar())
  })

  it('shows required reasoning without a dismiss action and clears it on a non-thinking model', async () => {
    await page.viewport(1024, 720)
    useModelProvider.setState({
      selectedModel: {
        ...cloudModel,
        reasoning: { supportsThinking: true, canDisable: false },
      },
    })
    useGeneralSetting.setState({ disableReasoning: true })
    render(withTranslations(<ChatInput standardLayout initialMessage />))
    await act(async () => settle())
    expect(
      screen.getByTitle('This model always uses reasoning')
    ).toHaveTextContent('Reasoning')
    expect(
      screen.queryByRole('button', { name: 'Turn off reasoning' })
    ).toBeNull()
    fireEvent.click(screen.getByTestId('composer-effort-trigger'))
    await screen.findByRole('slider')
    expect(screen.queryByRole('switch', { name: 'Reasoning' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'Escape' })
    await act(async () => {
      useModelProvider.setState({
        selectedModel: {
          ...cloudModel,
          reasoning: { supportsThinking: false },
        },
      })
      await settle()
    })
    expect(toolbar().querySelector('.composer-chip')).toBeNull()
    expect(screen.queryByTestId('composer-effort-trigger')).toBeNull()
    expect(useGeneralSetting.getState().disableReasoning).toBe(true)
  })

  it.each([280, 310, 460, 638, 720])(
    'keeps the standard controls aligned with both chips at %i px',
    async (width) => {
      await page.viewport(1024, 720)
      setFontSize(width < 400 ? XL_FONT_SIZE : DEFAULT_FONT_SIZE)
      useMCPServers.setState({
        mcpServers: { exa: { command: '', args: [], env: {}, active: true } },
      })
      useAppState.setState({
        tools: [
          { name: 'search', server: 'exa', description: '', inputSchema: {} },
        ],
      })
      useModelProvider.setState({
        selectedModel: {
          ...cloudModel,
          displayName: 'Qwen3.5 4B',
          reasoning: { supportsThinking: true, canDisable: true },
        },
      })
      useGeneralSetting.setState({
        disableReasoning: false,
        reasoningBudget: 'medium',
      })
      render(
        withTranslations(
          <AgentWorkspaceLayout
            threadId="sample"
            workspace={{ externalRoots: [] }}
            onAddExternal={vi.fn()}
            refreshKey={0}
          >
            <div className="chat-thread" style={{ width }}>
              <ChatInput standardLayout initialMessage />
            </div>
          </AgentWorkspaceLayout>
        )
      )
      await act(async () => settle())
      const field = screen
        .getByTestId('composer-attach')
        .closest('.home-field')!
        .getBoundingClientRect()
      const mode = screen.getByRole('button', { name: /^(Manual|Auto)$/ })
      const settings = screen.getByRole('button', {
        name: 'Assistant settings',
      })
      const chips = toolbar().querySelectorAll('.composer-chip')
      expect(chips).toHaveLength(2)
      const first = mode.getBoundingClientRect()
      const last = settings.getBoundingClientRect()
      expect(first.top - field.bottom).toBeCloseTo(8, 0)
      expect(first.left - field.left).toBeCloseTo(6, 0)
      expect(field.right - last.right).toBeCloseTo(6, 0)
      expect(getComputedStyle(mode).color).toBe(
        getComputedStyle(settings).color
      )
      for (const control of [
        mode,
        settings,
        ...chips,
        pillShell(),
        toolbar().querySelector('.composer-connectors')!,
      ]) {
        expect(control.getBoundingClientRect().height).toBe(28)
      }
      const end = chips[1].getBoundingClientRect()
      const pill = pillShell().getBoundingClientRect()
      expect(pill.top >= end.bottom + 3 || pill.left >= end.right + 7).toBe(
        true
      )
      if (width === 720) expect(last.top).toBeCloseTo(first.top, 0)
      expectNoHorizontalOverflow(toolbar())
    }
  )

  afterEach(() => {
    useGeneralSetting.setState({
      disableReasoning: true,
      reasoningBudget: 'medium',
    })
  })

  it.each([360, 540, 1024])(
    'keeps the context meter, model and settings clear at %i px',
    async (width) => {
      await page.viewport(width, 720)
      await i18n.changeLanguage('ru')
      setFontSize(XL_FONT_SIZE)
      useThreads.setState({ currentThreadId: 'sample' })
      useMessages.getState().setMessages('sample', [
        {
          ...convertUIMessageToThreadMessage(
            {
              id: 'usage',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Hello' }],
            },
            'sample'
          ),
          metadata: { usage: { totalTokens: 2048 } },
        },
      ])
      render(
        withTranslations(
          <AgentWorkspaceLayout
            threadId="sample"
            workspace={{ externalRoots: [] }}
            onAddExternal={vi.fn()}
            refreshKey={0}
          >
            <div className="chat-thread w-full px-3">
              <ChatInput standardLayout showContext threadId="sample" />
            </div>
          </AgentWorkspaceLayout>
        )
      )
      await act(async () => settle())
      const meter = screen.getByRole('button', { name: /Context usage/ })
      const settings = screen.getByRole('button', {
        name: i18n.t('chat:runSettings.title'),
      })
      const pill = pillShell().getBoundingClientRect()
      expect(meter.getBoundingClientRect().right).toBeLessThanOrEqual(
        pill.left + 1
      )
      expect(pill.right).toBeLessThanOrEqual(
        settings.getBoundingClientRect().left + 1
      )
      expectInViewport(settings)
      expectNoHorizontalOverflow(toolbar())
      // A required Reasoning chip is not a button. Include it when checking
      // the entire leading group, which can wrap above the meter.
      const gauge = meter.getBoundingClientRect()
      const controls = toolbar().querySelectorAll(
        '[data-approval-mode], .composer-connectors, .composer-chip'
      )
      expect(controls.length).toBeGreaterThan(0)
      for (const control of controls) {
        const box = control.getBoundingClientRect()
        expect(
          box.right <= gauge.left + 1 || box.bottom + 3 <= gauge.top,
          name(control)
        ).toBe(true)
      }
    }
  )

  const cases = [360, 1024, 1280].flatMap((width) =>
    [DEFAULT_FONT_SIZE, XL_FONT_SIZE].flatMap((fontSize) =>
      (['light', 'dark'] as const).map((theme) => ({ width, fontSize, theme }))
    )
  )

  it.each(cases)(
    'aligns the open chat at $width / $fontSize / $theme',
    async ({ width, fontSize, theme }) => {
      await page.viewport(width, 800)
      setFontSize(fontSize)
      setTheme(theme)
      if (fontSize === XL_FONT_SIZE) await i18n.changeLanguage('ru')
      useMCPServers.setState({
        mcpServers: { exa: { command: '', args: [], env: {}, active: true } },
      })
      useAppState.setState({
        tools: [
          { name: 'search', server: 'exa', description: '', inputSchema: {} },
        ],
      })
      useModelProvider.setState({
        selectedModel: {
          ...cloudModel,
          reasoning: {
            supportsThinking: true,
            canDisable: true,
            effortValues: [],
          },
        },
      })
      useGeneralSetting.setState({
        disableReasoning: true,
        reasoningBudget: 'off',
      })
      const title = 'Getting started with Atomic Chat'
      render(
        withTranslations(
          <main className="app-shell flex">
            {width >= 1024 && <aside className="w-[292px] shrink-0" />}
            {/* The route outlet is a block inside SidebarInset. */}
            <div className="size-full min-w-0" data-testid="chat-outlet">
              <ChatThreadLayout
                threadId="sample"
                title={fontSize === XL_FONT_SIZE ? title.repeat(10) : title}
                composer={<ChatInput standardLayout threadId="sample" />}
              >
                <MessageItem
                  message={{
                    id: 'question',
                    role: 'user',
                    parts: [
                      {
                        type: 'text',
                        text: 'Let’s explore the Atomic Chat interface.',
                      },
                    ],
                  }}
                  isFirstMessage
                  isLastMessage={false}
                  status="ready"
                  onEdit={vi.fn()}
                />
                <MessageItem
                  message={{
                    id: 'answer',
                    role: 'assistant',
                    parts: [
                      {
                        type: 'text',
                        text: 'Use the sidebar to browse models, images, video, cloud providers, the local server and settings.',
                      },
                    ],
                  }}
                  isFirstMessage={false}
                  isLastMessage
                  status="ready"
                  onRegenerate={vi.fn()}
                />
              </ChatThreadLayout>
            </div>
          </main>
        )
      )
      await act(async () => settle())
      const attach = screen.getByTestId('composer-attach')
      const field = attach.closest('.home-field')!.getBoundingClientRect()
      const bubble = document.querySelector('.chat-user-bubble')!
      const answer = document.querySelector('.thread-messages .markdown')!
      const outlet = screen.getByTestId('chat-outlet').getBoundingClientRect()
      const log = screen.getByRole('log').getBoundingClientRect()
      const composer = attach
        .closest('.thread-composer')!
        .getBoundingClientRect()
      expect(bubble.getBoundingClientRect().top).toBeGreaterThanOrEqual(log.top)
      expect(answer.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        log.bottom
      )
      expect(log.bottom).toBeCloseTo(composer.top, 0)
      expect(composer.bottom).toBeCloseTo(outlet.bottom, 0)
      expect(field.height).toBe(48)
      expect(getComputedStyle(bubble).borderRadius).toBe('16px')
      expect(bubble.getBoundingClientRect().right).toBeCloseTo(
        field.right - 8,
        0
      )
      expect(answer.getBoundingClientRect().left).toBeCloseTo(field.left + 8, 0)
      expectInViewport(toolbar())
      expectNoHorizontalOverflow(toolbar())
      const open = async () => {
        fireEvent.keyDown(attach, { key: 'Enter' })
        const menu = await screen.findByRole('menu')
        await act(async () => settle())
        return menu
      }
      const menu = await open()
      expectInViewport(menu)
      expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        field.top + 1
      )
      const [web, reasoning] = screen.getAllByRole('menuitemcheckbox')
      expect(web).toHaveAttribute('aria-checked', 'true')
      expect(reasoning).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(reasoning)
      await act(async () => settle())
      expect(reasoning).toHaveAttribute('aria-checked', 'true')
      expect(useGeneralSetting.getState().reasoningBudget).toBe('medium')
      fireEvent.keyDown(menu, { key: 'Escape' })
      await act(async () => settle())
      expectNoHorizontalOverflow(toolbar())
      fireEvent.click(
        screen.getByRole('button', {
          name: i18n.t('chat:composer.disableReasoning'),
        })
      )
      expect(attach).toHaveFocus()
      expect(useGeneralSetting.getState().disableReasoning).toBe(true)
    }
  )
})

describe('chat tabs and split panes', () => {
  afterEach(() => {
    useWorkspacePreviewStore.getState().clearViews()
    useConversationLayout.setState({
      ids: [],
      split: null,
      focusedSide: 'left',
    })
    useThreads.setState({ threads: {} })
    useMessages.setState({ messages: {} })
    usePrompt.getState().clearDraft('second')
  })

  it('reorders tabs by pointer and drops the active chat to the right while keeping the mode labels', async () => {
    await page.viewport(1280, 800)
    setFontSize(DEFAULT_FONT_SIZE)
    const tabs = useConversationLayout.getState()
    useThreads
      .getState()
      .setThreads(
        ['first', 'second'].map((id) => ({ id, title: id }) as Thread)
      )
    tabs.open('first')
    tabs.open('second')
    useMessages.getState().setMessages('second', [])
    render(
      withTranslations(
        <main className="app-shell flex h-screen">
          <ChatThreadLayout
            threadId="first"
            title="First chat"
            composer={<ChatInput standardLayout threadId="first" />}
          >
            <p>Active pane</p>
          </ChatThreadLayout>
        </main>
      )
    )
    await act(async () => settle())
    const first = screen.getByRole('button', { name: 'first' })
    const second = screen.getByRole('button', { name: 'second' })
    await userEvent.dragAndDrop(second, first, {
      targetPosition: { x: 4, y: 12 },
    })
    expect(useConversationLayout.getState().ids).toEqual(['second', 'first'])
    const content = screen.getByText('Active pane')
    await userEvent.dragAndDrop(first, content, {
      targetPosition: { x: content.clientWidth - 4, y: 6 },
    })
    await act(async () => settle())
    expect(useConversationLayout.getState().split).toEqual({
      left: 'second',
      right: 'first',
    })
    const mode = screen.getByRole('button', { name: /^(Manual|Auto)$/ })
    fireEvent.keyDown(mode, { key: 'Enter' })
    expect(
      await screen.findByRole('menuitem', { name: /^Manual / })
    ).toBeVisible()
    expect(screen.getByRole('menuitem', { name: /^Auto / })).toBeVisible()
    await act(async () => settle())
    expectNoHorizontalOverflow(screen.getByRole('menu'))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await act(async () => settle())
    fireEvent.click(
      screen.getByRole('button', { name: 'Close tab for second' })
    )
    expect(useConversationLayout.getState().split).toBeNull()
    expect(useConversationLayout.getState().ids).toEqual(['first'])
    expect(useThreads.getState().threads.second).toBeDefined()
  })

  it.each([1024, 1280])(
    'opens both panes from the tab menu at %s px and folds on narrow windows',
    async (width) => {
      await page.viewport(width, 800)
      setFontSize(width === 1024 ? XL_FONT_SIZE : DEFAULT_FONT_SIZE)
      setTheme(width === 1024 ? 'dark' : 'light')
      const lay = useConversationLayout.getState()
      const ids = ['first', 'second', 'third', 'fourth', 'agent']
      useThreads.getState().setThreads(
        ids.map(
          (id) =>
            ({
              id,
              title: id.repeat(10),
              metadata: id === 'agent' ? { kind: 'agent' } : {},
            }) as Thread
        )
      )
      for (const id of ids) lay.open(id, id === 'agent')
      usePrompt.getState().setDraft('second', 'A parked draft')
      useMessages.getState().setMessages('second', [
        convertUIMessageToThreadMessage(
          {
            id: 'answer',
            role: 'assistant',
            parts: [{ type: 'text', text: 'From the other chat' }],
          },
          'second'
        ),
      ])
      render(
        withTranslations(
          <main className="app-shell flex h-screen">
            <aside className="w-[292px] shrink-0" />
            <ChatThreadLayout
              threadId="first"
              title="First chat"
              workspaceProps={{
                workspace: { externalRoots: [] },
                resources: {
                  inputs: [],
                  results: [
                    { id: 'one', kind: 'code', name: 'file.js', code: '42' },
                  ],
                },
              }}
              composer={<ChatInput standardLayout threadId="first" />}
            >
              <p>Active pane</p>
              <ArtifactTrigger code="<h1>Sample</h1>" />
            </ChatThreadLayout>
          </main>
        )
      )
      await act(async () => settle())
      const nav = screen.getByRole('navigation', { name: 'Open chats' })
      expect(nav.querySelectorAll('[data-chat-tab-id]')).toHaveLength(4)
      expectInViewport(screen.getByRole('button', { name: 'New Chat' }))
      const tab = screen.getByRole('button', { name: 'second'.repeat(10) })
      fireEvent.keyDown(tab, { key: 'F10', shiftKey: true })
      fireEvent.click(
        await screen.findByRole('menuitem', { name: 'Open on the right' })
      )
      await act(async () => settle())
      expect(screen.getByText('From the other chat')).toBeVisible()
      const other = screen.getByRole('button', { name: 'A parked draft' })
      const active = document.querySelector<HTMLElement>('.split-active-pane')!
      const results = screen.getByRole('button', { name: 'Open results' })
      expect(active).toContainElement(results)
      const adjacent = other.getBoundingClientRect()
      const tabs = nav.getBoundingClientRect()
      await act(async () => {
        await userEvent.click(results)
      })
      await act(settle)
      const panel = screen.getByRole('complementary', { name: 'Results' })
      expect(active).toContainElement(panel)
      expect(results.closest('[inert]')).not.toBeNull()
      const panelTop = panel.getBoundingClientRect().top
      expect(panelTop).toBeGreaterThanOrEqual(tabs.bottom)
      expect(panel.getBoundingClientRect().right).toBeCloseTo(
        active.getBoundingClientRect().right,
        0
      )
      expect(other.getBoundingClientRect().left).toBe(adjacent.left)
      expect(nav.getBoundingClientRect().width).toBe(tabs.width)
      await act(async () => {
        await userEvent.click(
          within(panel).getByRole('button', { name: 'Close results' })
        )
      })
      await act(settle)
      expect(results).toHaveFocus()
      const source = within(active).getByRole('button', { name: /HTML preview/ })
      await act(async () => {
        await userEvent.click(source)
      })
      await act(settle)
      const preview = within(active).getByRole('region', { name: 'Preview' })
      expect(preview.getBoundingClientRect().top).toBe(panelTop)
      expect(preview.getBoundingClientRect().width).toBeCloseTo(
        active.clientWidth,
        0
      )
      expect(other.getBoundingClientRect().left).toBe(adjacent.left)
      await act(async () => {
        await userEvent.click(
          within(preview).getByRole('button', { name: 'Hide preview' })
        )
      })
      await act(settle)
      expect(source.closest('[inert]')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Show preview' })).toBeNull()
      expect(other.getBoundingClientRect().left).toBeGreaterThan(
        active.getBoundingClientRect().right
      )
      expectNoHorizontalOverflow(active)
      expectNoHorizontalOverflow(toolbar())
      expectNoHorizontalOverflow(document.body)
      expect(screen.getAllByRole('textbox')).toHaveLength(1)
      await page.viewport(800, 800)
      await act(async () => settle())
      expect(screen.queryByText('From the other chat')).toBeNull()
      await page.viewport(width, 800)
      await act(async () => settle())
      fireEvent.click(screen.getAllByRole('button', { name: 'Close pane' })[1])
      expect(screen.queryByText('From the other chat')).toBeNull()
      expect(useConversationLayout.getState().ids).toEqual(ids)
      expect(usePrompt.getState().getDraft('second')).toBe('A parked draft')
    }
  )
})

describe('reading tools in the active chat', () => {
  it.each([
    { width: 1024, font: XL_FONT_SIZE, theme: 'dark' as const },
    { width: 1280, font: DEFAULT_FONT_SIZE, theme: 'light' as const },
  ])(
    'finds and quotes rendered text at $width px',
    async ({ width, font, theme }) => {
      await page.viewport(width, 800)
      setFontSize(font)
      setTheme(theme)
      const onQuote = vi.fn()
      const clear = vi.fn()
      const passage = 'Long selection '.repeat(60)
      const { container } = render(
        withTranslations(
          <main className="app-shell flex h-screen">
            <aside className="w-[292px] shrink-0" data-message-id="other">
              <p data-chat-selectable>Review notes</p>
            </aside>
            <ChatThreadLayout
              threadId="reading"
              title="Reading"
              onQuote={onQuote}
              composer={
                <ChatInput
                  standardLayout
                  threadId="reading"
                  quotedReply={{ text: passage, messageId: 'earlier' }}
                  onClearQuote={clear}
                />
              }
            >
              <MessageItem
                message={{
                  id: 'question',
                  role: 'user',
                  metadata: {
                    quoted_reply: {
                      text: 'Review notes',
                      messageId: 'earlier',
                    },
                  },
                  parts: [
                    { type: 'text', text: '> Review notes\n\nWhat next?' },
                  ],
                }}
                isFirstMessage
                isLastMessage={false}
                status="ready"
              />
              <MessageItem
                message={{
                  id: 'answer',
                  role: 'assistant',
                  parts: [
                    {
                      type: 'text',
                      text: 'A **review** example.\n\n- [ ] Review notes\n- [x] Done',
                    },
                  ],
                }}
                chatThreadId="reading"
                isFirstMessage={false}
                isLastMessage
                status="ready"
                isAnimating={false}
              />
            </ChatThreadLayout>
          </main>
        )
      )
      await act(async () => settle())
      expect(container.querySelector('.chat-user-quote')).toHaveTextContent(
        'Review notes'
      )
      expect(screen.getByText('What next?')).toBeVisible()
      expect(
        container.querySelector('[data-composer-quote] p')!.clientHeight
      ).toBeLessThanOrEqual(40)
      fireEvent.click(
        screen.getByRole('button', { name: 'Remove quoted text' })
      )
      expect(clear).toHaveBeenCalledOnce()
      const task = screen.getByRole('checkbox', { name: 'Review notes' })
      fireEvent.click(task)
      expect(task).toBeChecked()
      fireEvent.click(task)
      const field = screen.getByTestId('chat-input')
      field.focus()
      fireEvent.keyDown(document, { key: 'f', ctrlKey: true, shiftKey: true })
      expect(container.querySelector('[data-chat-find-input]')).toBeNull()
      fireEvent.keyDown(document, { key: 'f', metaKey: true })
      const find = screen.getByRole('textbox', { name: 'Find in conversation' })
      expect(find).toHaveFocus()
      fireEvent.change(find, { target: { value: 'review notes' } })
      await act(async () => settle())
      expect(screen.getByText('1/2')).toBeVisible()
      expectNoHorizontalOverflow(screen.getByRole('search'))
      expectNoHorizontalOverflow(
        container.querySelector<HTMLElement>('.split-active-pane')!
      )
      await userEvent.keyboard('{Enter}')
      expect(screen.getByText('2/2')).toBeVisible()
      await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
      expect(screen.getByText('1/2')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))
      expect(screen.getByText('2/2')).toBeVisible()
      fireEvent.keyDown(find, { key: 'Escape' })
      expect(find.isConnected).toBe(false)
      expect(field).toHaveFocus()
      await act(async () => settle())
      const range = document.createRange()
      range.selectNodeContents(screen.getByText('review'))
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      fireEvent(document, new Event('selectionchange'))
      const ask = await screen.findByRole('button', { name: 'Ask about this' })
      expectInViewport(ask)
      fireEvent.click(ask)
      expect(onQuote).toHaveBeenCalledWith({
        text: 'review',
        messageId: 'answer',
      })
      expect(field).toHaveFocus()
    }
  )
})
