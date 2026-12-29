import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { EMBEDDING_MODEL_ID } from '@/constants/models'
import TextareaAutosize from 'react-textarea-autosize'
import {
  cn,
  formatBytes,
  LOCAL_LLAMACPP_PROVIDER,
  isLlamacppProvider,
  getModelDisplayName,
} from '@/lib/utils'
import { imageAttachmentsAllowed } from '@/lib/managed-engine/chat'
import { restoreFailedPrompt, selectDraft, usePrompt } from '@/hooks/usePrompt'
import { useThreads } from '@/hooks/useThreads'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  memo,
  lazy,
  Suspense,
} from 'react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu'
import { ArrowRight, ArrowUp, ChevronDown } from '@/components/icons/lucide'
import {
  IconBulb,
  IconCodeCircle2,
  IconPlayerStopFilled,
  IconX,
  IconPaperclip,
  IconPlus,
  IconLoader2,
} from '@/components/icons/tabler'
import type { QuotedReply } from '@/lib/quoted-reply'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { captureChatSendBlocked } from '@/lib/chat-telemetry'
import { describeProviderState } from '@/lib/onboarding'

import { modelStopKey, useAppState } from '@/hooks/useAppState'
import { switchToModel } from '@/utils/switchModel'
import {
  ReplyModelGate,
  type ReplyModelGateResolution,
} from '@/containers/ReplyModelGate'
import { captureReplyGateReady } from '@/lib/reply-gate-telemetry'
import {
  useReplyModelAutoStart,
  useReplyModelPreview,
} from '@/hooks/useReplyModelAutoStart'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { chatChoiceForEngine } from '@/lib/onboarding/jobs'
import { useDeferredFirstSend } from '@/stores/deferred-first-send-store'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { useModelLoad } from '@/hooks/useModelLoad'
import { syncActiveModelsFromEngines } from '@/utils/activeModelsSync'
import { generateId, type ChatStatus } from 'ai'
import { useRouter } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { TEMPORARY_CHAT_ID, TEMPORARY_CHAT_QUERY_ID } from '@/constants/chat'
import { composerThreadKey as buildComposerThreadKey } from '@/lib/composer-thread-key'
import {
  InitialMessageFile,
  useInitialMessage,
} from '@/hooks/useInitialMessage'
import { useOptimisticUserMessage } from '@/hooks/useOptimisticUserMessage'
import { buildOptimisticUserMessage } from '@/lib/optimisticUserMessage'
import { localStorageKey } from '@/constants/localStorage'
import { defaultModel } from '@/lib/models'
import { assistantForNewChat } from '@/lib/samplingParams'
import { useAssistant } from '@/hooks/useAssistant'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import {
  usePackageSelection,
  commandNames,
  loadInstalled,
  selectedPackageIds,
  usePiPackages,
  usePackageCommands,
} from '@/stores/pi-packages'
import DropdownPlugins from '@/containers/DropdownPlugins'
import ToolCostHint from '@/containers/ToolCostHint'
import { RoundedPuzzle } from '@/components/icons/composer'
import { PuzzleIcon } from '@/components/animated-icon/puzzle'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTools } from '@/hooks/useTools'
import { ContextSizeControl } from './ContextSizeControl'
import { AssistantSettingsButton } from './chatInput/AssistantSettingsButton'
import { TokenCounter } from '@/components/TokenCounter'
import { useMessages } from '@/hooks/useMessages'
import { useShallow } from 'zustand/react/shallow'
import { BROWSER_SERVER_KEYS } from '@/constants/mcp-connectors'
import { McpExtensionToolLoader } from './McpExtensionToolLoader'
import {
  ContentType,
  ExtensionTypeEnum,
  MCPExtension,
  MessageStatus,
  ThreadMessage,
  fs,
  VectorDBExtension,
} from '@janhq/core'
import { ExtensionManager } from '@/lib/extension'
import { useAttachments } from '@/hooks/useAttachments'
import { toast } from 'sonner'
import { isAppShuttingDown, watchAppShutdown } from '@/lib/app-shutdown'
import { isPlatformTauri } from '@/lib/platform/utils'
import { processAttachmentsForSend } from '@/lib/attachmentProcessing'
import { useAttachmentIngestionPrompt } from '@/hooks/useAttachmentIngestionPrompt'
import {
  NEW_THREAD_ATTACHMENT_KEY,
  useChatAttachments,
} from '@/hooks/useChatAttachments'

import {
  Attachment,
  createImageAttachment,
  createDocumentAttachment,
  createAudioAttachment,
  createVideoAttachment,
} from '@/types/attachment'
import { AttachmentChip } from '@/containers/AttachmentChip'
import {
  AttachmentPreviewDialog,
  type AttachmentPreviewSource,
} from '@/containers/AttachmentPreviewDialog'
import { attachmentPreviewMediaType } from '@/lib/attachment-preview'
import { readAgentDocuments } from './chatInput/agentDocuments'
import { agentTextExtensions, isAgentText } from '@/lib/pi/attachments'
import { FileTooLargeError } from '@/lib/readFileBytes'
import { readImageAttachmentFromPath } from '@/containers/chatInput/imageFromPath'
import {
  readAudioAttachmentFromPath,
  audioMimeTypeFromExtension,
  getAudioDurationSeconds,
} from '@/containers/chatInput/audioFromPath'
import { downscaleImageDataUrl } from '@/lib/imageDownscale'
import { useTauriDragDrop } from '@/containers/chatInput/useTauriDragDrop'
import {
  DOCUMENT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  classifyDroppedPaths,
} from '@/containers/chatInput/classifyDroppedPaths'
import JanBrowserExtensionDialog from '@/containers/dialogs/JanBrowserExtensionDialog'
import { useJanBrowserExtension } from '@/hooks/useJanBrowserExtension'
import { VisionModelDialog } from '@/containers/dialogs/VisionModelDialog'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import DropdownModelProvider from '@/containers/DropdownModelProvider'
import WebSearchToggle from '@/containers/WebSearchToggle'
import { ComposerPlusMenu } from './ComposerPlusMenu'
import { StartModeControl, TaskStartActions } from './chatInput/StartActions'
import { useHomeMultiline } from './chatInput/useHomeMultiline'
import {
  ConnectorMentionMenu,
  ConnectorMentionMirror,
} from '@/containers/chatInput/ComposerConnectorMention'
import { useComposerConnectorMention } from '@/containers/chatInput/useComposerConnectorMention'
import VoiceInputToggle from '@/containers/VoiceInputToggle'
import VoiceRecordingBar from '@/containers/chatInput/VoiceRecordingBar'
import { useVoiceInput } from '@/hooks/useVoiceInput'
import {
  captureAnchor as captureDictationAnchor,
  mergeDictation,
  revertDictation,
} from '@/lib/voice/promptMerge'
import { VOICE_ACTIVE_PHASES } from '@/constants/voice'
import { ttftPreBegin } from '@/lib/ttft-timing'
import { ModelFactory } from '@/lib/model-factory'
import { AgentApprovalModeSelect } from '@/containers/AgentApprovalModeSelect'
import { ToolsHub, type ToolsLocation } from './ToolsHub'
import { useTaskSkills } from '@/hooks/useTaskSkills'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import {
  AgentSkillSlashMenu,
  type SkillOption,
} from '@/containers/AgentSkillSlashMenu'
import {
  recentSkills,
  recordSkill,
  skillSuggestions,
  skillTitle,
  removeAgentSkillInvocation,
  containsAgentSkillInvocation,
  findAvailableAgentSkill,
  findAgentSkillSlashQuery,
  moveAgentSkillActiveIndex,
  prependAgentSkillInvocation,
  replaceAgentSkillSlashQuery,
  type AgentSkillSlashQuery,
} from '@/containers/agentSkillSlash'
import { canUseAgentModel } from '@/lib/pi/agent-model'
import { composerDestination } from '@/lib/pi/composer-switch'
import { piSkillPrompt } from '@/lib/pi/integrations'
import { useAgentSkills } from '@/hooks/useAgentSkills'

/** Every extension the paperclip's picker offers: whatever a drop accepts. */
const AgentModels = lazy(() => import('@/containers/hub/AgentModels'))

const ATTACHABLE_EXTENSIONS = [
  ...IMAGE_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...DOCUMENT_EXTENSIONS,
]

/**
 * One action system for the composer toolbar (design review D3). Every icon
 * action — paperclip, folder, tools, web search, microphone — is the same
 * ghost `icon-sm` button: 28 px drawn, the control height the 2026-10-27
 * density pass set, with an invisible 36 px click target (`hit-area-36`).
 * Neighbours sit 8 px apart, so those targets tile edge to edge without
 * overlapping. Send is the one filled action, with a 40 px target; the model
 * pill is a selection, not an action, and keeps its own outlined shape.
 */
const COMPOSER_ICON_ACTION = 'relative hit-area-36'
/** Its 6 px right margin is the 40 px target's reach past the 28 px circle,
 *  so the target stays inside the slot that animates Send in and out. */
const COMPOSER_SEND_ACTION = 'relative hit-area-40 rounded-full mr-1.5'

type AttachRouteOptions = {
  /**
   * Images arrived while the model cannot see them. A drop says so in a
   * toast; the paperclip offers to download a vision model instead, as the
   * old "Add Images" item did.
   */
  onImagesNeedVision?: () => void
}

const getFileTypeFromExtension = (fileName: string): string => {
  const extension = fileName.toLowerCase().split('.').pop()
  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    default:
      return ''
  }
}

type ChatInputProps = {
  mode?: 'agent' | 'chat'
  reviewingPlan?: boolean
  planModeLocked?: boolean
  composerKey?: string
  startView?: 'new' | 'project'
  showContext?: boolean
  agentContextControl?: React.ReactNode
  approvalSlot?: React.ReactNode
  className?: string
  containerClassName?: string
  quotedReply?: QuotedReply | null
  onClearQuote?: () => void
  standardLayout?: boolean
  minRows?: number
  showSpeedToken?: boolean
  model?: ThreadModel
  initialMessage?: boolean
  preselectedAgentSkillName?: string
  projectId?: string
  /**
   * The thread page's route thread. Keys this composer's state (draft,
   * approval mode, voice) from its first render; the global
   * `currentThreadId` is only set later, in the page's effect.
   */
  threadId?: string
  onSubmit?: (
    text: string,
    files?: InitialMessageFile[],
    agentSkillName?: string
  ) => void | Promise<void | false>
  onInputError?: (message: string) => void
  onFollowUp?: (text: string, files?: InitialMessageFile[]) => void | Promise<void>
  onStop?: () => void
  chatStatus?: ChatStatus
}

const ChatInput = memo(function ChatInput({
  mode = 'chat',
  composerKey,
  startView,
  showContext,
  agentContextControl,
  approvalSlot,
  planModeLocked = false,
  reviewingPlan,
  className,
  containerClassName,
  quotedReply,
  onClearQuote,
  standardLayout: allowStandardLayout = false,
  minRows: requestedRows,
  initialMessage,
  preselectedAgentSkillName,
  projectId,
  threadId,
  onSubmit,
  onInputError,
  onFollowUp,
  onStop,
  chatStatus,
}: ChatInputProps) {
  const layout = useInterfaceSettings(state => state.composerLayout)
  const standardLayout = allowStandardLayout && layout !== 'compact'
  const minRows = requestedRows ?? (standardLayout && !startView ? 1 : 2)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const pendingCompletionCaretRef = useRef<number | null>(null)
  const composerAnchorRef = useRef<HTMLDivElement>(null)
  const [compactComposer, setCompactComposer] = useState(false)
  const [chipSlot, setChipSlot] = useState<HTMLDivElement | null>(null)
  const toolbarStartRef = useRef<HTMLDivElement>(null)
  const toolbarStartContentRef = useRef<HTMLDivElement>(null)
  const modelPillSlotRef = useRef<HTMLDivElement>(null)
  const [compactModelPill, setCompactModelPill] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [rows, setRows] = useState(1)
  const serviceHub = useServiceHub()
  const abortControllers = useAppState((state) => state.abortControllers)
  const loadingModel = useAppState((state) => state.loadingModel)
  const serverStatus = useAppState((state) => state.serverStatus)
  const tools = useAppState((state) => state.tools)
  const cancelToolCall = useAppState((state) => state.cancelToolCall)
  const reduceMotion = useInterfaceSettings(state => state.reduceMotion)
  const reducedMotion = useReducedMotion() || reduceMotion
  // Narrow selectors on purpose. Subscribing to the whole voice store
  // would pull in `level`, which updates ~20 times a second.
  const voicePhase = useVoiceInput((state) => state.phase)
  const voiceOwner = useVoiceInput((state) => state.ownerKey)
  const voiceCommitted = useVoiceInput((state) => state.committed)
  const voiceAnchor = useVoiceInput((state) => state.anchor)
  const voiceOutcome = useVoiceInput((state) => state.lastOutcome)
  const lastDictatedValueRef = useRef('')
  const currentThreadId = useThreads((state) =>
    startView ? undefined : state.currentThreadId
  )
  const updateCurrentThreadModel = useThreads(
    (state) => state.updateCurrentThreadModel
  )
  const { t } = useTranslation()
  const spellCheckChatInput = useGeneralSetting(
    (state) => state.spellCheckChatInput
  )
  const tokenCounterCompact = useGeneralSetting(
    (state) => state.tokenCounterCompact
  )
  const maxImageSizePx = useGeneralSetting((state) => state.maxImageSizePx)
  useTools()
  const router = useRouter()
  const createThread = useThreads((state) => state.createThread)
  const selectedModel = useModelProvider((state) => state.selectedModel)
  const selectedProvider = useModelProvider((state) => state.selectedProvider)
  const selectModelProvider = useModelProvider(
    (state) => state.selectModelProvider
  )
  const updateProvider = useModelProvider((state) => state.updateProvider)
  const getProviderByName = useModelProvider((state) => state.getProviderByName)
  // Import completion refreshes the provider library without selecting or
  // starting the new model. A compact primitive revision lets the queued-send
  // effect below notice that its download has become an installed model.
  const modelLibraryRevision = useModelProvider((state) =>
    state.providers
      .map(
        (provider) =>
          `${provider.provider}:${provider.models.map((model) => model.id).join(',')}`
      )
      .join('|')
  )

  // The start routes share the editor, but Agent permissions, workspace,
  // plan and package selection must stay on the task's own key.
  const composerThreadKey = startView
    ? buildComposerThreadKey({ isComposer: true, projectId })
    : composerKey ?? buildComposerThreadKey({
        isComposer: Boolean(initialMessage),
        currentThreadId: threadId ?? currentThreadId,
        projectId,
      })
  const modeKey = composerKey ?? composerThreadKey
  const attachmentsKey = startView
    ? `draft:${composerThreadKey}`
    : currentThreadId ?? NEW_THREAD_ATTACHMENT_KEY
  // The unsent draft belongs to this composer: it is read and written by
  // this key, so another chat's text is never rendered or overwritten here.
  // Binding makes it the store's `prompt` for the other readers.
  const prompt = usePrompt(selectDraft(composerThreadKey))
  const setPrompt = useCallback(
    (value: string) => usePrompt.getState().setDraft(composerThreadKey, value),
    [composerThreadKey]
  )
  const bindDraft = usePrompt((state) => state.bindDraft)
  useLayoutEffect(() => {
    bindDraft(composerThreadKey)
    // Older builds stored unsent tasks separately. Recover one only when
    // opening Agent with a completely empty editor.
    if (startView && modeKey !== composerThreadKey) {
      const drafts = usePrompt.getState()
      const previous = drafts.getDraft(modeKey)
      if (
        previous &&
        !drafts.getDraft(composerThreadKey) &&
        !useChatAttachments.getState().getAttachments(attachmentsKey).length
      ) {
        drafts.setDraft(composerThreadKey, previous)
        drafts.clearDraft(modeKey)
      }
    }
  }, [attachmentsKey, bindDraft, composerThreadKey, modeKey, startView])
  // This composer owns the microphone only if it started the session —
  // home and an open thread can both be mounted at once.
  const isVoiceActive =
    voiceOwner === composerThreadKey && VOICE_ACTIVE_PHASES.has(voicePhase)
  // Insertion outlives the recording. The tail phrase is transcribed after the
  // microphone closes, so it arrives together with the `stopped` event — by
  // which point the phase is `idle` and `isVoiceActive` is already false.
  const isVoiceOwned = voiceOwner === composerThreadKey
  // Skills work on both engines now; the web build has no `invoke`, so the
  // hook stays off there.
  const {
    skills: installedSkills,
    load: reloadSkills,
    loading: agentSkillsLoading,
    setEnabled: setAgentSkillEnabled,
  } = useAgentSkills(IS_TAURI)
  const [selectedAgentSkill, setSelectedAgentSkill] =
    useState<SkillOption | null>(null)
  // Pi handles package commands directly, including their /skill: prefix.
  const agentSkillName = selectedAgentSkill?.packageName
    ? undefined
    : selectedAgentSkill?.name
  const preselectedAgentSkillAppliedRef = useRef<string | null>(null)
  const [agentSkillSlashQuery, setAgentSkillSlashQuery] =
    useState<AgentSkillSlashQuery | null>(null)
  const [agentSkillMenuOpen, setAgentSkillMenuOpen] = useState(false)
  const [agentSkillActiveIndex, setAgentSkillActiveIndex] = useState(0)
  const installedPackages = usePiPackages((state) => state.installed)
  const packageIds = usePackageSelection(
    (state) => selectedPackageIds(state, modeKey)
  )
  const registeredCommands = usePackageCommands(
    (state) => state.byThread[modeKey]
  )
  const packageProject = useThreads(
    (state) => projectId ?? state.threads?.[modeKey]?.metadata?.project?.id
  )
  const projectEnvironment = useSecureEnvironments((state) =>
    packageProject ? state.environments[packageProject] : undefined
  )
  const restrictedProject = Boolean(projectEnvironment)
  const planning = useAgentMode((state) => Boolean(state.planModes[modeKey]))
  useEffect(() => {
    if (mode === 'agent' && IS_TAURI) void loadInstalled()
  }, [mode])
  const agentSkills = useTaskSkills(
    installedSkills,
    mode === 'agent' ? modeKey : undefined,
    planning,
    projectEnvironment,
    tools
  )
  const [recent, setRecent] = useState(recentSkills)
  const [manager, setManager] = useState<ToolsLocation>()
  const agentSkillListId = useId()
  const packageCommands = useMemo(() => {
    const commands = new Map<string, string>()
    if (mode !== 'agent' || !packageIds.length) return commands
    for (const pkg of installedPackages) {
      for (const name of commandNames(
        [pkg],
        packageIds,
        registeredCommands ?? [],
        planning || restrictedProject
      )) {
        commands.set(name, pkg.name)
      }
    }
    return commands
  }, [
    installedPackages,
    mode,
    packageIds,
    planning,
    restrictedProject,
    registeredCommands,
  ])

  const eligibleAgentSkills = useMemo<SkillOption[]>(() => {
    const query = agentSkillSlashQuery?.query ?? ''
    const skills = skillSuggestions(agentSkills, query, recent)
    if (
      !packageCommands.size ||
      (agentSkillSlashQuery && agentSkillSlashQuery.start !== 0)
    )
      return skills
    const options: SkillOption[] = [...skills]
    for (const [name, packageName] of packageCommands) {
      if (
        (name.toLowerCase().includes(query) ||
          packageName.toLowerCase().includes(query)) &&
        !skills.some((skill) => skill.name === name)
      )
        options.push({ name, packageName })
    }
    if (!query) {
      const rank = ({ name }: SkillOption) =>
        recent.includes(name) ? recent.indexOf(name) : recent.length
      options.sort((a, b) => rank(a) - rank(b))
    }
    return options
  }, [recent, agentSkillSlashQuery, agentSkills, packageCommands])
  const isDraftComposer = initialMessage || (mode === 'agent' && !threadId)
  const approvalMode = useAgentMode((state) =>
    isDraftComposer || (!threadId && !currentThreadId)
      ? state.getDraftApprovalMode(modeKey)
      : (state.approvalModes[modeKey] ?? 'manual')
  )
  const setPlanMode = useAgentMode((state) => state.setPlanMode)
  const chooseApprovalMode = useAgentMode((state) => state.chooseApprovalMode)

  useLayoutEffect(() => {
    const caret = pendingCompletionCaretRef.current
    if (caret === null) return
    pendingCompletionCaretRef.current = null
    textareaRef.current?.focus()
    textareaRef.current?.setSelectionRange(caret, caret)
  }, [prompt, agentSkillMenuOpen, selectedAgentSkill])

  useLayoutEffect(() => {
    const element = composerAnchorRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const update = (width: number) => setCompactComposer(width < 620)
    update(element.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width === 'number') update(width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // What the DOM shows: a resize can be measured between deciding to fold and
  // React committing that, so the unfolded width is read only from a commit.
  const committedCompactModelPillRef = useRef(compactModelPill)
  useLayoutEffect(() => {
    committedCompactModelPillRef.current = compactModelPill
  }, [compactModelPill])

  // The model pill folds down only when the toolbar has no room
  // for the whole pill. Its room is its own slot plus the width the controls
  // on the left leave unused; folding only moves width between the two, so
  // the sum, and with it the decision, holds once taken. The unfolded width
  // is remembered in rem, so a font size change while folded stays right.
  useLayoutEffect(() => {
    const start = toolbarStartRef.current
    const startContent = toolbarStartContentRef.current
    const slot = modelPillSlotRef.current
    if (
      !start ||
      !startContent ||
      !slot ||
      typeof ResizeObserver === 'undefined'
    ) {
      return
    }
    let unfoldedRem = 0
    const update = () => {
      const startBox = start.getBoundingClientRect()
      // Not laid out (hidden, or a test DOM without layout): nothing to fit.
      if (startBox.width === 0) return
      const rem =
        parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const slotWidth = slot.getBoundingClientRect().width
      if (!committedCompactModelPillRef.current) unfoldedRem = slotWidth / rem
      const row = start.parentElement
      const trailing = slot.parentElement
      if (standardLayout && row && trailing) {
        // Measure the whole line even after the controls wrap. The model
        // keeps its name and regains Effort on a line of its own.
        const rowStyle = getComputedStyle(row)
        const gap = parseFloat(rowStyle.columnGap) || 0
        const space =
          row.getBoundingClientRect().width -
          gap -
          startContent.getBoundingClientRect().width -
          (trailing.getBoundingClientRect().width - slotWidth)
        const compactWidth = parseFloat(
          rowStyle.getPropertyValue('--compact-model-width')
        )
        setCompactModelPill(
          space >= compactWidth && space + 0.5 < unfoldedRem * rem
        )
        return
      }
      const startStyle = getComputedStyle(start)
      const unused =
        startBox.width -
        parseFloat(startStyle.paddingLeft) -
        parseFloat(startStyle.paddingRight) -
        startContent.getBoundingClientRect().width
      // Half a pixel of slack keeps subpixel rounding from flipping it.
      setCompactModelPill(unused + slotWidth + 0.5 < unfoldedRem * rem)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(start)
    observer.observe(startContent)
    observer.observe(slot)
    if (standardLayout && start.parentElement) observer.observe(start.parentElement)
    if (standardLayout && slot.parentElement) observer.observe(slot.parentElement)
    return () => observer.disconnect()
  }, [standardLayout])

  useEffect(() => {
    if (!preselectedAgentSkillName) {
      preselectedAgentSkillAppliedRef.current = null
      return
    }
    if (
      agentSkillsLoading ||
      preselectedAgentSkillAppliedRef.current === preselectedAgentSkillName
    ) {
      return
    }
    const skill = findAvailableAgentSkill(
      agentSkills,
      preselectedAgentSkillName
    )
    preselectedAgentSkillAppliedRef.current = preselectedAgentSkillName
    if (!skill) return

    setSelectedAgentSkill(skill)
    const currentPrompt = usePrompt.getState().getDraft(composerThreadKey)
    const next = prependAgentSkillInvocation(currentPrompt, skill.name)
    if (next.value !== currentPrompt) setPrompt(next.value)
  }, [
    agentSkills,
    agentSkillsLoading,
    composerThreadKey,
    preselectedAgentSkillName,
    setPrompt,
  ])

  useEffect(() => {
    setAgentSkillActiveIndex(0)
  }, [agentSkillSlashQuery?.query])

  const handleApprovalModeChange = useCallback(
    (mode: 'manual' | 'skip') => {
      chooseApprovalMode(modeKey, mode)
    },
    [modeKey, chooseApprovalMode]
  )

  // Get current thread messages for token counting
  const threadMessages = useMessages(
    useShallow((state) =>
      currentThreadId ? state.messages[currentThreadId] : []
    )
  )

  const maxRows = 10
  const ATTACHMENT_AUTO_INLINE_FALLBACK_BYTES = 512 * 1024

  const [message, setMessage] = useState('')
  const [dropdownToolsAvailable, setDropdownToolsAvailable] = useState(false)
  const [tooltipToolsAvailable, setTooltipToolsAvailable] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [previewSource, setPreviewSource] =
    useState<AttachmentPreviewSource | null>(null)
  // The Send slot clips its button only while it grows or shrinks; settled,
  // the button's focus ring must show whole.
  const [sendControlMoving, setSendControlMoving] = useState(false)
  const [hasMmproj, setHasMmproj] = useState(false)
  const [showVisionModelPrompt, setShowVisionModelPrompt] = useState(false)
  const [agentPickerOpen, setAgentPickerOpen] = useState(false)
  const [replyGateOpen, setReplyGateOpen] = useState(false)
  /**
   * The message the user typed before there was anything to answer with.
   *
   * Armed when a model is on its way — resolved silently by
   * `useReplyModelAutoStart`, or chosen in the widget: starting, downloading,
   * or a cloud provider just connected — and consumed the moment that model
   * can actually answer. Survives the widget closing: a download is minutes
   * long, and holding a modal open for it would be worse than useless.
   */
  const [queuedSend, setQueuedSend] = useState<
    | (ReplyModelGateResolution & {
        /** Armed by a Send to a model the user had stopped — not the reply
         *  gate, so it is left out of the gate's funnel. */
        resumesStoppedModel?: boolean
      })
    | null
  >(null)
  const { tryAutoStart } = useReplyModelAutoStart()
  const [isPreparingDocumentAttachments, setIsPreparingDocumentAttachments] =
    useState(false)
  const activeModels = useAppState(useShallow((state) => state.activeModels))

  const isModelActive = selectedModel?.id
    ? activeModels.includes(selectedModel.id)
    : false

  useEffect(() => watchAppShutdown(), [])

  // Auto-start local model (llamacpp/mlx) when selected so the indicator and send
  // button reflect its status. Uses the unified switchToModel to ensure only one
  // model runs across all local providers. switchToModel manages loadingModel,
  // activeModels and is serialised, so no manual state juggling is needed here.
  useEffect(() => {
    const isLocal =
      selectedProvider === 'mlx' ||
      selectedProvider === 'llamacpp' ||
      selectedProvider === 'llamacpp-upstream' ||
      selectedProvider === 'atomic-prism'
    if (
      !isLocal ||
      !selectedModel?.id ||
      loadingModel ||
      serverStatus === 'pending'
    )
      return

    let cancelled = false

    const ensureLocalModelRunning = async () => {
      // Quitting: the core no longer takes calls, and a probe or load started
      // now only fails with CORE_NOT_RUNNING.
      if (isAppShuttingDown()) return
      try {
        const {
          switchToModel,
          shouldAttemptAutoStart,
          isExplicitSwitchPending,
        } = await import('@/utils/switchModel')
        const { isAnyChatBusy } = await import('@/stores/chat-session-store')
        if (cancelled) return

        // Never reshuffle engines while an answer is being generated: a
        // switch runs `stopAllModelsExcept` / `stopAllModels`, which SIGKILLs
        // the llama-server that is streaming. `chatStatus` covers this
        // composer's thread; `isAnyChatBusy` covers other threads and the
        // home/project composers that get no `chatStatus`. The effect re-runs
        // once the stream ends (`chatStatus` is a dependency).
        if (
          chatStatus === 'submitted' ||
          chatStatus === 'streaming' ||
          isAnyChatBusy()
        )
          return

        // An explicit pick (dropdown / send) is already driving this exact
        // target. It changes the selection first, so this effect fires while
        // that switch is in flight — probing the engines here only duplicates
        // its work and enqueues a redundant switch behind it.
        if (isExplicitSwitchPending(selectedProvider, selectedModel.id)) return

        const [actualActive, activeAcrossProviders] = await Promise.all([
          serviceHub.models().getActiveModels(selectedProvider),
          serviceHub.models().getActiveModels(),
        ])
        if (cancelled) return

        // getActiveModels() only inspects on-device engines; merge with any
        // cloud model that was activated elsewhere so we don't wipe it on
        // every navigation into a thread.
        syncActiveModelsFromEngines(activeAcrossProviders || [])

        if (actualActive.includes(selectedModel.id)) {
          // The selected provider already serves this model. If another
          // engine holds a stray copy (both llama.cpp providers list the
          // same GGUF dir, so a post-download auto-start can land in the
          // other one), drop only that copy — a full `switchToModel` would
          // tear down the serving engine as well. `getActiveModels()` with
          // no provider de-duplicates ids across engines, so the same model
          // loaded twice is invisible there; probe the other engines.
          const otherEngines = (
            ['llamacpp', 'llamacpp-upstream', 'atomic-prism', 'mlx'] as const
          ).filter((engine) => engine !== selectedProvider)
          const strayCopies = await Promise.all(
            otherEngines.map((engine) =>
              serviceHub
                .models()
                .getActiveModels(engine)
                .catch(() => [] as string[])
            )
          )
          if (cancelled) return
          if (
            actualActive.length > 1 ||
            strayCopies.some((models) => models.length > 0)
          ) {
            await serviceHub
              .models()
              .stopAllModelsExcept(selectedModel.id, selectedProvider)
            if (cancelled) return
            syncActiveModelsFromEngines([selectedModel.id])
          }
          return
        }

        // WS2: don't auto-retry a model that just failed terminally (missing
        // file/binary) or is still within its backoff window — this is what
        // turned a failed load into a tight restart loop. Explicit user
        // switches (dropdown/send) don't go through this gate.
        if (
          isAppShuttingDown() ||
          !shouldAttemptAutoStart(selectedProvider, selectedModel.id)
        )
          return
        await switchToModel({
          modelId: selectedModel.id,
          providerName: selectedProvider,
          serviceHub,
          isAutoStart: true,
        })
      } catch (err) {
        console.warn('Failed to auto-start local model:', err)
      }
    }

    ensureLocalModelRunning()
    return () => {
      cancelled = true
    }
  }, [
    loadingModel,
    selectedProvider,
    selectedModel?.id,
    serverStatus,
    serviceHub,
    // ATO-244: re-run when the model flips from active to inactive without
    // selectedModel/selectedProvider changing — e.g. when the backend crashes
    // mid-generation and DataProvider.tsx's session-died handler drops it
    // from `activeModels`. Without this, staying on the same model/provider
    // (the common "New chat" case) never re-checks and just keeps sending
    // into the dead backend. The one extra re-run once `switchToModel`
    // finishes and marks the model active again is a harmless no-op (the
    // active-model check above short-circuits immediately).
    isModelActive,
    // Re-check after a stream ends: the busy guard above skipped the probe.
    chatStatus,
  ])

  const modelLoadError = useModelLoad((state) => state.modelLoadError)
  const modelLoadErrorModelId = useModelLoad(
    (state) => state.modelLoadErrorModelId
  )

  const isLocalModelNotReady =
    (selectedProvider === 'mlx' ||
      selectedProvider === 'llamacpp' ||
      selectedProvider === 'llamacpp-upstream' ||
      selectedProvider === 'atomic-prism') &&
    !!selectedModel?.id &&
    !activeModels.includes(selectedModel.id)

  // Block sending (incl. the home screen, where onSubmit is undefined) the
  // instant the selected model's load fails; !loadingModel keeps a merely
  // starting model sendable.
  const selectedModelLoadFailed =
    isLocalModelNotReady &&
    !loadingModel &&
    !!modelLoadError &&
    modelLoadErrorModelId === selectedModel?.id

  // The user stopped this model by hand (Settings → Stop). Auto-start leaves it
  // down, so Send is what brings it back — it must not wait on a load that
  // nothing is going to start.
  const selectedModelStoppedByUser = useAppState(
    (state) =>
      !!selectedModel?.id &&
      state.userStoppedModels.includes(
        modelStopKey(selectedProvider, selectedModel.id)
      )
  )
  const resumesStoppedModel =
    isLocalModelNotReady && selectedModelStoppedByUser && !loadingModel

  const blockSendUntilModelReady =
    (mode !== 'agent' &&
      isLocalModelNotReady &&
      !!onSubmit &&
      !resumesStoppedModel) ||
    (mode !== 'agent' && selectedModelLoadFailed)
  /**
   * Nothing is selected, so there is nothing to send with.
   *
   * This is the normal state of every cold launch, not an edge case:
   * `preloadModelOnStartup` is off by default and `main.tsx` clears the
   * persisted selection on boot. Pressing Send here used to produce a red line;
   * it now opens the "what do I reply with?" widget.
   */
  const needsReplyModel = !selectedModel
  /** A model that can answer right now — a loaded local one, or a cloud one. */
  const canSendToSelectedModel = !!selectedModel && !isLocalModelNotReady

  const setSelectedAssistant = useAssistant(
    (state) => state.setPendingAssistant
  )

  // No auto-selection: let the user explicitly pick an assistant

  // Jan Browser Extension hook
  const {
    //! when bringing back the Browse button: hasConfig: hasJanBrowserMCPConfig, isLoading: isJanBrowserMCPLoading,
    isActive: janBrowserMCPActive,
    dialogOpen: extensionDialogOpen,
    dialogState: extensionDialogState,
    toggleBrowser: handleBrowseClick,
    handleCancel: handleExtensionDialogCancel,
    setDialogOpen: setExtensionDialogOpen,
  } = useJanBrowserExtension()

  // Check if model supports browser feature (requires both vision and tools)
  const modelSupportsBrowser = useMemo(() => {
    const capabilities = selectedModel?.capabilities || []
    return capabilities.includes('vision') && capabilities.includes('tools')
  }, [selectedModel?.capabilities])

  // Tool-driven controls (the tools dropdown, web search, document ingest)
  // stay visible while no model is picked yet: an empty toolbar reads as a
  // broken composer, and picking a model is the very next thing the user does.
  // Once a model is selected the real `tools` capability decides.
  const supportsTools = useMemo(
    () =>
      !selectedModel ||
      (selectedModel.capabilities?.includes('tools') ?? false),
    [selectedModel]
  )
  // Agent drafts can be configured before picking a model. Once atomic-engine
  // is selected, keep the same Core capability gate as the Agent picker.
  const showToolControls =
    supportsTools || (mode === 'agent' && selectedProvider !== 'atomic-engine')

  const connectorPicker = useComposerConnectorMention(
    prompt,
    modeKey,
    Boolean(isDraftComposer),
    projectEnvironment,
    !isVoiceActive && showToolControls,
    (value, caret) => {
      if (value === prompt) {
        textareaRef.current?.setSelectionRange(caret, caret)
      } else {
        pendingCompletionCaretRef.current = caret
        setPrompt(value)
      }
      setAgentSkillMenuOpen(false)
    }
  )
  const showConnectors = connectorPicker.choices.length > 0

  // MLX advertises audio input as `audio`. The upstream llama.cpp extension
  // reports `audio_to_text` for a GGUF with an audio projector.
  const capabilities = selectedModel?.capabilities
  const hasAudio =
    capabilities?.includes('audio') ||
    (selectedProvider === 'llamacpp-upstream' &&
      capabilities?.includes('audio_to_text'))

  // Auto-disable browser feature when model doesn't support it
  useEffect(() => {
    if (janBrowserMCPActive && !modelSupportsBrowser) {
      handleBrowseClick()
    }
  }, [janBrowserMCPActive, modelSupportsBrowser, handleBrowseClick])

  const attachmentsEnabled = useAttachments((s) => s.enabled)
  const parsePreference = useAttachments((s) => s.parseMode)
  const maxFileSizeMB = useAttachments((s) => s.maxFileSizeMB)
  const autoInlineContextRatio = useAttachments((s) => s.autoInlineContextRatio)

  const attachments = useChatAttachments(
    useCallback(
      (state) => state.getAttachments(attachmentsKey),
      [attachmentsKey]
    )
  )
  const incompatibleFiles = mode === 'agent' && attachments.some(
    (file) => !isAgentText(file) && (file.type !== 'image' || !file.dataUrl)
  )
  const uploadedImages = useMemo(
    () =>
      attachments
        .filter((a) => a.type === 'image' && a.dataUrl)
        .map((a) => ({
          name: a.name,
          type: a.mimeType || getFileTypeFromExtension(a.name),
          size: a.size || 0,
          base64: a.base64 || '',
          dataUrl: a.dataUrl!,
        })),
    [attachments]
  )
  const attachmentsKeyRef = useRef(attachmentsKey)
  const setAttachmentsForThread = useChatAttachments(
    (state) => state.setAttachments
  )
  const clearAttachmentsForThread = useChatAttachments(
    (state) => state.clearAttachments
  )
  const transferAttachments = useChatAttachments(
    (state) => state.transferAttachments
  )
  const { downloads, localDownloadingModels, resumableDownloads } =
    useDownloadStore(
    useShallow((state) => ({
      downloads: state.downloads,
      localDownloadingModels: state.localDownloadingModels,
      resumableDownloads: state.resumableDownloads,
    }))
    )

  useEffect(() => {
    attachmentsKeyRef.current = attachmentsKey
  }, [attachmentsKey])

  const ingestingDocs = attachments.some(
    (a) => a.type === 'document' && a.processing
  )
  const ingestingAny = attachments.some((a) => a.processing)
  const hasPendingDocumentAttachments = mode !== 'agent' && attachments.some(
    (a) => a.type === 'document' && !a.processed
  )
  const embeddingModelDownload = downloads[EMBEDDING_MODEL_ID]
  const isEmbeddingModelDownloading =
    localDownloadingModels.has(EMBEDDING_MODEL_ID) || !!embeddingModelDownload
  const isAttachmentPipelineBusy =
    ingestingAny ||
    isPreparingDocumentAttachments ||
    (hasPendingDocumentAttachments &&
      (isEmbeddingModelDownloading || !!loadingModel))

  const lastTransferredThreadId = useRef<string | null>(null)

  useEffect(() => {
    if (
      currentThreadId &&
      lastTransferredThreadId.current !== currentThreadId
    ) {
      transferAttachments(NEW_THREAD_ATTACHMENT_KEY, currentThreadId)
      lastTransferredThreadId.current = currentThreadId
    }
  }, [currentThreadId, transferAttachments])

  const updateAttachmentProcessing = useCallback(
    (
      fileName: string,
      status: 'processing' | 'done' | 'error' | 'clear_all',
      updatedAttachment?: Partial<Attachment>
    ) => {
      const targetKey = attachmentsKeyRef.current
      const storeState = useChatAttachments.getState()

      // A parked draft can have an unrelated file with the same name.
      const allMatchingKeys = Object.entries(storeState.attachmentsByThread)
        .filter(([key, list]) =>
          !key.startsWith('draft:') && list?.some((att) => att.name === fileName)
        )
        .map(([key]) => key)

      // Always include targetKey and all matching keys
      const keysToUpdate = new Set([targetKey, ...allMatchingKeys])

      const applyUpdate = (key: string) => {
        if (status === 'clear_all') {
          clearAttachmentsForThread(key)
          return
        }

        setAttachmentsForThread(key, (prev) =>
          prev.map((att) =>
            att.name === fileName
              ? {
                  ...att,
                  ...updatedAttachment,
                  processing: status === 'processing',
                  processed:
                    status === 'done'
                      ? true
                      : (updatedAttachment?.processed ?? att.processed),
                }
              : att
          )
        )
      }

      keysToUpdate.forEach((key) => applyUpdate(key as string))
    },
    [clearAttachmentsForThread, setAttachmentsForThread]
  )

  // Check for mmproj existence or vision capability when model changes
  useEffect(() => {
    const checkMmprojSupport = async () => {
      if (selectedModel && selectedModel?.id) {
        try {
          // Images follow the model's vision capability; never for TensorRT-LLM.
          setHasMmproj(imageAttachmentsAllowed(selectedProvider, selectedModel))
        } catch (error) {
          console.error('Error checking mmproj:', error)
          setHasMmproj(false)
        }
      }
    }

    checkMmprojSupport()
  }, [selectedModel, selectedModel?.capabilities, selectedProvider, serviceHub])

  // Check if there are active MCP servers
  const connectorTools = useMemo(
    () => tools.filter((tool) => !BROWSER_SERVER_KEYS.includes(tool.server)),
    [tools]
  )
  const hasActiveMCPServers = connectorTools.length > 0

  // Get MCP extension and its custom component
  const extensionManager = ExtensionManager.getInstance()
  const mcpExtension = extensionManager.get<MCPExtension>(ExtensionTypeEnum.MCP)
  const MCPToolComponent = mcpExtension?.getToolComponent?.()

  const updateAgentSkillSlashQuery = (value: string, cursor: number | null) => {
    const nextQuery = findAgentSkillSlashQuery(value, cursor)
    setAgentSkillSlashQuery(nextQuery)
    setAgentSkillMenuOpen(
      (IS_TAURI || agentSkills.length > 0 || packageCommands.size > 0) &&
        nextQuery !== null
    )
  }

  const dismissSkills = () => {
    setAgentSkillMenuOpen(false)
    setAgentSkillSlashQuery(null)
  }

  useEffect(() => {
    if (!agentSkillMenuOpen) return
    const outside = (event: PointerEvent) => {
      if (
        !(event.target instanceof Node) ||
        event.target === textareaRef.current ||
        document.getElementById(agentSkillListId)?.contains(event.target)
      )
        return
      dismissSkills()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [agentSkillMenuOpen, agentSkillListId])

  const removeSkill = () => {
    if (selectedAgentSkill)
      setPrompt(removeAgentSkillInvocation(prompt, selectedAgentSkill.name))
    setSelectedAgentSkill(null)
    textareaRef.current?.focus()
  }

  useEffect(() => {
    if (!selectedAgentSkill || agentSkillsLoading || manager) return
    const name = selectedAgentSkill.name
    const available = selectedAgentSkill.packageName
      ? packageCommands.get(name) === selectedAgentSkill.packageName
      : agentSkills.some(
          (skill) =>
            skill.name === name &&
            skill.enabled &&
            skill.compatible &&
            !skill.error
        )
    if (!available) {
      setSelectedAgentSkill(null)
      setPrompt(removeAgentSkillInvocation(prompt, name))
    }
  }, [
    selectedAgentSkill,
    packageCommands,
    agentSkills,
    agentSkillsLoading,
    manager,
    prompt,
    setPrompt,
  ])

  const handleAgentSkillToggle = async (name: string, enabled: boolean) => {
    try {
      if (mode === 'agent') {
        useToolAvailable.getState().setSkillMuted(modeKey, name, !enabled)
      } else await setAgentSkillEnabled(name, enabled)
    } catch (reason) {
      toast.error(String(reason))
    }
  }

  const browseSkills = (query = '') => {
    setAgentSkillMenuOpen(false)
    setManager({ page: 'skills', query })
  }

  const handleAgentSkillSelect = (skill: SkillOption) => {
    if (skill.enabled === false) return browseSkills(skill.name)
    const previous = selectedAgentSkill?.name
    const clean =
      previous && previous !== skill.name
        ? removeAgentSkillInvocation(prompt, previous)
        : prompt
    const next = agentSkillSlashQuery
      ? replaceAgentSkillSlashQuery(prompt, agentSkillSlashQuery, skill.name)
      : prependAgentSkillInvocation(clean, skill.name)
    if (agentSkillSlashQuery && previous && previous !== skill.name) {
      const before = next.value.slice(0, next.cursor)
      next.cursor = removeAgentSkillInvocation(before, previous).length
      next.value = removeAgentSkillInvocation(next.value, previous)
    }
    pendingCompletionCaretRef.current = next.cursor
    setPrompt(next.value)
    setRecent(recordSkill(skill.name))
    setSelectedAgentSkill(skill)
    dismissSkills()
    textareaRef.current?.focus()
  }

  const closeManager = () => {
    setManager(undefined)
    dismissSkills()
    void reloadSkills()
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const attachSkillAudio = async () => {
    try {
      const file = await serviceHub.dialog().open({
        multiple: false,
        filters: [
          {
            name: t('common:taskTools.audio'),
            extensions:
              mode === 'agent'
                ? ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'webm']
                : ['mp3', 'wav'],
          },
        ],
      })
      if (typeof file !== 'string') return
      if (mode === 'agent') {
        // Pi accepts image parts only. Whisper reads the selected file by path.
        const draft = usePrompt.getState().getDraft(composerThreadKey)
        setPrompt(draft + ' ' + JSON.stringify(file))
      } else await ingestAudioPaths([file])
    } catch (e) {
      toast.error(t('chat:composer.attachFailed'), { description: String(e) })
    } finally {
      textareaRef.current?.focus()
    }
  }

  // Read the caret at the moment the microphone is pressed; dictated text is
  // spliced there and whatever is to the right is preserved.
  const captureVoiceAnchor = useCallback(
    () =>
      captureDictationAnchor(
        usePrompt.getState().getDraft(composerThreadKey),
        textareaRef.current?.selectionStart ?? null
      ),
    [composerThreadKey]
  )

  // Recompute the whole value from the anchor on every new phrase rather than
  // appending, so a dropped render can never duplicate a phrase.
  useEffect(() => {
    if (!isVoiceOwned || !voiceAnchor) return
    // A discarded recording is the revert effect's business, not ours.
    if (voiceOutcome === 'cancelled') return
    const { value, caret, insertedLength } = mergeDictation(
      voiceAnchor,
      voiceCommitted
    )
    lastDictatedValueRef.current = value
    setPrompt(value)
    useVoiceInput.getState().noteInserted(insertedLength)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(caret, caret)
    })
  }, [isVoiceOwned, voiceAnchor, voiceCommitted, voiceOutcome, setPrompt])

  // Cancelling removes exactly what this session inserted — unless the user
  // edited the field meanwhile, in which case the text is theirs and stays.
  useEffect(() => {
    if (voiceOutcome !== 'cancelled') return
    const state = useVoiceInput.getState()
    if (state.ownerKey !== null && state.ownerKey !== composerThreadKey) return
    if (!voiceAnchor) return

    if (state.canRevert) {
      const reverted = revertDictation(
        usePrompt.getState().getDraft(composerThreadKey),
        voiceAnchor,
        state.insertedLength
      )
      if (reverted) {
        setPrompt(reverted.value)
        requestAnimationFrame(() => {
          textareaRef.current?.setSelectionRange(reverted.caret, reverted.caret)
        })
      }
    } else if (state.insertedLength > 0) {
      toast.info(t('common:voiceInput.keptOnCancel'))
    }
    state.reset()
  }, [voiceOutcome, voiceAnchor, composerThreadKey, setPrompt, t])

  // Stop dictation when this composer goes away, otherwise the microphone
  // stays open with nowhere to put the text. That includes a start still
  // waiting for the voice model: left alone it opened the microphone once the
  // model was up, for a composer that no longer existed.
  useEffect(() => {
    return () => {
      const state = useVoiceInput.getState()
      if (
        state.ownerKey === composerThreadKey &&
        (state.sessionId || state.phase === 'starting')
      ) {
        void state.cancel()
      }
    }
  }, [composerThreadKey])

  const queueFirstMessage = useCallback(
    (downloadModelIds: string[], onboardingRun?: number) => {
      const agent = useAgentMode.getState()
      const queueId = generateId()
      const project = projectId
        ? useThreadManagementStore.getState().getFolderById(projectId)
        : undefined
      const assistant = assistantForNewChat(project?.assistantId)
      useDeferredFirstSend.getState().enqueue({
        id: queueId,
        prompt: usePrompt.getState().getDraft(composerThreadKey),
        downloadModelIds,
        onboardingRun,
        createdAt: Date.now(),
        composerKey: composerThreadKey,
        project,
        assistant: assistant ?? null,
        agentState: agent.getDraftState(composerThreadKey),
      })
      return queueId
    },
    [composerThreadKey, projectId]
  )

  const setupRun = useOnboardingStore((state) => {
    if (state.phase !== 'handedOff' || !state.choice || !state.engineProvider)
      return null
    if (state.engineSetup) return state.startedAt
    if (!chatChoiceForEngine(state.choice, state.engineProvider)) return null
    return state.jobs.some((job) => job.kind === 'chat' && job.phase !== 'done')
      ? state.startedAt
      : null
  })
  const setupSend = useDeferredFirstSend((state) =>
    state.queued?.onboardingRun != null &&
    state.queued.composerKey === composerThreadKey
      ? state.queued
      : null
  )
  const canQueueSetup =
    setupRun != null &&
    !selectedModel &&
    initialMessage &&
    !onSubmit &&
    !attachments.length &&
    mode !== 'agent' &&
    !window.location.search.includes(`${TEMPORARY_CHAT_QUERY_ID}=true`)

  // Setup already has an explicit local target. Do not preview an unrelated
  // fallback or describe this button as opening the model picker.
  const replyModelPreview = useReplyModelPreview(
    mode !== 'agent' && needsReplyModel && !canQueueSetup
  )
  const needsModelSendLabel = mode === 'agent'
    ? t('hub:agent.title')
    : canQueueSetup
    ? t('onboarding:engine.queueSend')
    : replyModelPreview
      ? t('chat:replyGate.sendWith', { model: replyModelPreview.option.label })
      : t('chat:replyGate.sendHint')

  const sendFromComposer = async (prompt: string, afterResponse: boolean) => {
    if (!prompt.trim()) {
      return
    }
    if (setupSend || incompatibleFiles || (startView && planModeLocked)) return
    if (mode === 'agent') {
      // Check the live registry before creating a task or consuming the draft.
      const owner = getProviderByName(selectedProvider)
      const listed = owner?.models.find((model) => model.id === selectedModel?.id)
      if (selectedModelLoadFailed || !canUseAgentModel(owner, listed)) {
        setPrompt(prompt)
        setAgentPickerOpen(true)
        return
      }
    }
    if (canQueueSetup) {
      // The root owns this message even if the user explores other pages.
      setPrompt(prompt)
      queueFirstMessage([], setupRun)
      return
    }
    if (!selectedModel) {
      // The composer cannot answer this, but the device often can: a model
      // from last time, a connected cloud provider, the only model on disk.
      // Decide silently first, and hold the message — it is sent, unchanged,
      // the moment something is ready to answer with (ATO-461).
      setPrompt(prompt)
      const auto = tryAutoStart()
      if (auto) {
        setQueuedSend(auto)
        return
      }
      // Nothing to decide with: ask.
      setReplyGateOpen(true)
      // Everything downstream captures a turn; this returns before any of it,
      // so the most common first-run dead end produced no event at all. Now
      // that ATO-453 answers it with a widget, this is also the baseline the
      // widget's effect is measured against.
      // Mapped by hand: `describeProviderState` is camelCase and a spread
      // would ship its keys verbatim, leaving the documented snake_case
      // properties permanently empty in PostHog.
      const providerState = describeProviderState(
        useModelProvider.getState().providers
      )
      captureChatSendBlocked({
        reason: 'no_model',
        is_agent_mode: mode === 'agent',
        had_local_model_on_disk: providerState.hadLocalModelOnDisk,
        had_cloud_key: providerState.hadCloudKey,
      })
      return
    }
    if (resumesStoppedModel) {
      // Sending is the ask to bring a stopped model back: start it the way a
      // pick in the dropdown would, and hold the message until it can answer.
      setPrompt(prompt)
      void switchToModel({
        modelId: selectedModel.id,
        providerName: selectedProvider,
        serviceHub,
      }).catch((error) => {
        console.error('[ChatInput] failed to start the stopped model', error)
      })
      setQueuedSend({
        outcome: 'auto_start',
        branch: 'auto_start',
        decidedInMs: 0,
        openedAtMs: Date.now(),
        modelLabel: getModelDisplayName(selectedModel),
        resumesStoppedModel: true,
      })
      return
    }
    if (isAttachmentPipelineBusy) {
      toast.info('Please wait for attachments to finish processing')
      return
    }
    setMessage('')

    // A backend mismatch found by the last load is not raised here: its Fix
    // and Restart would end the request this send starts. The prompt waits
    // for the turn to finish (`SuboptimalBackendDialog`).

    // Use onSubmit prop if available (AI SDK), otherwise create thread and navigate
    if (onSubmit) {
      // Build file parts for AI SDK
      const files: InitialMessageFile[] = attachments
        .filter(
          (att) => (att.type === 'image' || att.type === 'audio') && att.dataUrl
        )
        .map((att) => ({
          type: 'file',
          name: att.name,
          mediaType:
            att.mimeType ??
            (att.type === 'audio' ? 'audio/mpeg' : 'image/jpeg'),
          url: att.dataUrl!,
        }))

      if (mode === 'agent' && attachments.some(isAgentText)) {
        setIsPreparingDocumentAttachments(true)
        try {
          const draft = usePrompt.getState().getDraft(composerThreadKey)
          files.push(...(await readAgentDocuments(attachments)))
          // A slow read may outlive the selected attachments or the question.
          if (
            usePrompt.getState().getDraft(composerThreadKey) !== draft ||
            useChatAttachments.getState().getAttachments(attachmentsKey) !== attachments
          ) return
        } catch {
          toast.error(t('chat:pi.textAttachmentError'))
          return
        } finally {
          setIsPreparingDocumentAttachments(false)
        }
      }

      const submit = afterResponse && onFollowUp ? onFollowUp : onSubmit
      setPrompt('')
      const accepted = await submit(
        mode === 'agent'
          ? piSkillPrompt(prompt, agentSkillName)
          : prompt,
        files.length > 0 ? files : undefined,
        agentSkillName
      )
      if (accepted === false) {
        restoreFailedPrompt(composerThreadKey, prompt)
        return
      }
      setSelectedAgentSkill(null)
      if (
        useChatAttachments.getState().getAttachments(attachmentsKey) ===
        attachments
      ) {
        clearAttachmentsForThread(attachmentsKey)
      }
    } else {
      // No onSubmit provided - create a new thread and navigate to it
      // Store the initial message in sessionStorage for the thread page to read
      const isTemporaryChat = window.location.search.includes(
        `${TEMPORARY_CHAT_QUERY_ID}=true`
      )

      const draftState = useAgentMode.getState().getDraftState(composerThreadKey)

      // Build message payload with attachments
      const files = attachments
        .filter(
          (att) => (att.type === 'image' || att.type === 'audio') && att.dataUrl
        )
        .map((att) => ({
          type: 'file',
          name: att.name,
          mediaType:
            att.mimeType ??
            (att.type === 'audio' ? 'audio/mpeg' : 'image/jpeg'),
          url: att.dataUrl!,
        }))

      // Snapshot documents synchronously before any await/navigation so the
      // store can be cleared immediately while we still know what to forward
      // to the new thread page.
      const docsSnapshot = attachments
        .filter((att) => att.type === 'document' || att.type === 'video')
        .map((att) => ({ ...att }))

      const messagePayload = {
        text: prompt,
        files: files.length > 0 ? files : [],
        documents: docsSnapshot.length > 0 ? docsSnapshot : undefined,
        agentSkillName,
      }

      // Clear input UI immediately so the chip and text disappear in the
      // same frame as the click. Otherwise the chip lingers under the new
      // thread's key (transferAttachments runs during await createThread)
      // until processAttachmentsForSend finishes indexing the document.
      setPrompt('')
      setSelectedAgentSkill(null)
      clearAttachmentsForThread(attachmentsKey)

      // #region agent log
      ttftPreBegin('home-submit-click', {
        isTemporaryChat,
        hasFiles: files.length > 0,
        hasDocs: docsSnapshot.length > 0,
        selectedProvider,
        selectedModelId: selectedModel?.id,
      })
      // #endregion

      // Pre-warm the local llama.cpp / MLX session in parallel with
      // createThread + navigation + ThreadDetail mount. By the time
      // `CustomChatTransport.sendMessages` calls `ModelFactory.createModel`,
      // the session-cache entry is already populated and the IPC round-trips
      // (`startModel` + `resolve_local_session`) are skipped, shaving
      // ~150–220ms off the critical path. Fire-and-forget — failures fall
      // back to the regular discovery path inside `createModel`.
      if (selectedModel?.id) {
        const prewarmProvider = getProviderByName(selectedProvider)
        if (prewarmProvider) {
          // #region agent log
          ttftPreBegin('prewarm-session-start', {
            provider: selectedProvider,
            modelId: selectedModel.id,
          })
          // #endregion
          void ModelFactory.prewarmSession(
            selectedProvider,
            selectedModel.id,
            prewarmProvider
          ).then(() => {
            // #region agent log
            ttftPreBegin('prewarm-session-done', {
              provider: selectedProvider,
              modelId: selectedModel.id,
            })
            // #endregion
          })
        }
      }

      if (isTemporaryChat) {
        // Stash payload in-memory keyed by the temporary thread id; the thread
        // page consumes it on mount. We avoid sessionStorage because base64
        // image data URLs can exceed the per-origin quota and silently abort
        // navigation with QuotaExceededError.
        useInitialMessage.getState().set(TEMPORARY_CHAT_ID, messagePayload)
        useAgentMode
          .getState()
          .transferThreadState(composerThreadKey, TEMPORARY_CHAT_ID, draftState)
        await router.navigate({
          to: route.threadsDetail,
          params: { threadId: TEMPORARY_CHAT_ID },
        })
      } else {
        // Get project metadata and assistant if projectId is provided
        let projectMetadata:
          | { id: string; name: string; updated_at: number }
          | undefined
        let projectAssistantId: string | undefined

        if (projectId) {
          try {
            const project = await serviceHub
              .projects()
              .getProjectById(projectId)
            if (project) {
              projectMetadata = {
                id: project.id,
                name: project.name,
                updated_at: project.updated_at,
              }
              projectAssistantId = project.assistantId
            }
          } catch (e) {
            console.warn('Failed to fetch project metadata:', e)
          }
        }

        const assistant = assistantForNewChat(projectAssistantId)

        // #region agent log
        ttftPreBegin('before-createThread')
        // #endregion
        const newThread = await createThread(
          {
            id: selectedModel?.id ?? defaultModel(selectedProvider),
            provider: selectedProvider,
          },
          prompt, // Use prompt as thread title
          assistant,
          projectMetadata
        )
        // #region agent log
        ttftPreBegin('after-createThread', { newThreadId: newThread.id })
        // #endregion

        // Clear selected assistant after creating thread
        setSelectedAssistant(undefined)

        // Mark the new thread with hasDocuments if any documents were embedded
        const hasEmbeddedDocs = attachments.some(
          (a) =>
            a.type === 'document' &&
            a.processed &&
            a.injectionMode === 'embeddings'
        )
        console.log(
          '[ChatInput:home] newThread:',
          newThread.id,
          'attachments:',
          attachments.length,
          'hasEmbeddedDocs:',
          hasEmbeddedDocs,
          'attachment states:',
          attachments.map((a) => ({
            name: a.name,
            type: a.type,
            processed: a.processed,
            injectionMode: a.injectionMode,
          }))
        )
        if (hasEmbeddedDocs) {
          useThreads.getState().updateThread(newThread.id, {
            metadata: { hasDocuments: true },
          })
          console.log(
            '[ChatInput:home] Set hasDocuments=true on thread',
            newThread.id
          )
        }

        useAgentMode
          .getState()
          .transferThreadState(composerThreadKey, newThread.id, draftState)

        useInitialMessage.getState().set(newThread.id, messagePayload)

        // Publish the optimistic user bubble before navigation so the
        // thread page renders it on its very first paint, even under
        // React StrictMode's mount → unmount → remount dev cycle. The
        // store-backed approach is independent of useState lazy-init
        // timing.
        const optimisticBubble = buildOptimisticUserMessage({
          threadId: newThread.id,
          text: prompt,
          imageFiles: files,
          documents: docsSnapshot,
        })
        if (optimisticBubble) {
          useOptimisticUserMessage
            .getState()
            .set(newThread.id, optimisticBubble)
        }

        // #region agent log
        ttftPreBegin('before-navigate', { newThreadId: newThread.id })
        // #endregion
        await router.navigate({
          to: route.threadsDetail,
          params: { threadId: newThread.id },
        })
      }
    }
  }

  const handleSendMessage = async (
    submitted: string,
    afterResponse = false
  ) => {
    let prompt = submitted
    try {
      // Flush the tail phrase first, or pressing Enter mid-sentence drops the
      // last few words the user just spoke. `stop()` resolves only once that
      // phrase has actually been transcribed, so the value has to be recomputed
      // afterwards — `submitted` was captured before those words existed.
      if (isVoiceActive) {
        await useVoiceInput.getState().stop()
        const { anchor, committed, lastOutcome } = useVoiceInput.getState()
        if (anchor && lastOutcome !== 'cancelled') {
          prompt = mergeDictation(anchor, committed).value
          setPrompt(prompt)
        }
      }
      await sendFromComposer(prompt, afterResponse)
    } catch (error) {
      restoreFailedPrompt(composerThreadKey, prompt)
      if (startView && !onSubmit && attachments.length) {
        setAttachmentsForThread(attachmentsKey, (current) =>
          current.length ? current : attachments
        )
      }
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  // Held in a ref so the queued-send effect below can depend on readiness
  // alone. `handleSendMessage` is a plain function rebuilt on every render, and
  // depending on it would re-fire the queued send on any unrelated keystroke.
  const sendMessageRef = useRef(handleSendMessage)
  sendMessageRef.current = handleSendMessage
  // Same reason: the queued send reads this composer's draft without
  // re-firing when the key changes.
  const composerThreadKeyRef = useRef(composerThreadKey)
  composerThreadKeyRef.current = composerThreadKey
  // The root queue entry this composer is completing itself (claimed, so the
  // root does not send it too); released to the root if New Chat unmounts.
  const claimedRootSendRef = useRef<string | null>(null)
  useEffect(
    () => () => {
      const claimed = claimedRootSendRef.current
      if (claimed) useDeferredFirstSend.getState().release(claimed)
    },
    []
  )

  const handleReplyGateResolved = useCallback(
    (resolution: ReplyModelGateResolution) => {
      const canRunFromRoot =
        Boolean(initialMessage) &&
        !onSubmit &&
        attachments.length === 0 &&
        (resolution.outcome === 'download' ||
          resolution.outcome === 'download_in_flight') &&
        (resolution.downloadModelIds?.length ?? 0) > 0

      if (canRunFromRoot) {
        // What the composer showed at Send travels with the message, for a
        // thread created after the user may have left (and changed it).
        const queueId = queueFirstMessage(resolution.downloadModelIds!)
        // Keep the fast path local while New Chat is still mounted. The root
        // queue is its navigation-safe backup and takes over only if the user
        // leaves this route before the download finishes.
        useDeferredFirstSend.getState().claim(queueId)
        claimedRootSendRef.current = queueId
        setQueuedSend(resolution)
        return
      }
      // Choosing a cloud key/subscription or importing a folder supersedes a
      // previously armed first-download queue.
      useDeferredFirstSend.getState().clear()
      setQueuedSend(resolution)
    },
    [attachments.length, initialMessage, onSubmit, queueFirstMessage]
  )

  const handleReplyGateDismissed = useCallback(() => {
    useDeferredFirstSend.getState().clear()
    setQueuedSend(null)
    setReplyGateOpen(false)
    useDeferredFirstSend.getState().clear()
  }, [])

  // A download deliberately lands in the library without auto-starting: an
  // import must not interrupt an unrelated active chat. A queued Send is the
  // exception because it is explicit intent to use that exact first model.
  // Once the imported id appears in the refreshed provider list, select and
  // start it; the existing readiness effect below sends the preserved draft.
  useEffect(() => {
    const ids = queuedSend?.downloadModelIds ?? []
    if (ids.length === 0 || selectedModel) return

    const providers = useModelProvider.getState().providers
    const imported = ids.some((id) =>
      providers.some((provider) =>
        provider.models.some(
          (model) => model.id === id || model.id === id.replace(/\//g, '\\')
        )
      )
    )
    if (!imported) return

    const resumed = tryAutoStart()
    if (!resumed) return
    setQueuedSend((current) =>
      current
        ? {
            ...current,
            resolution: resumed.resolution,
            modelLabel: resumed.modelLabel,
          }
        : current
    )
  }, [modelLibraryRevision, queuedSend, selectedModel, tryAutoStart])

  // Cancelling from the global download panel must disarm the queued Send as
  // well. The draft itself remains untouched in the composer.
  useEffect(() => {
    const ids = queuedSend?.downloadModelIds ?? []
    if (ids.some((id) => resumableDownloads.has(id))) {
      setQueuedSend(null)
    }
  }, [queuedSend, resumableDownloads])

  // A queued send that will not go out says so. The text stays in the field,
  // but nothing on screen told the user it was never sent.
  const tellQueuedSendHeld = useCallback(
    (reason: 'modelChanged' | 'modelLost' | 'modelStopped') => {
      const draft = usePrompt.getState().getDraft(composerThreadKeyRef.current)
      if (!draft.trim()) return
      toast.info(t(`chat:queuedSend.${reason}`), { id: 'queued-send-held' })
    },
    [t]
  )

  // The model a queued send waits for: the one selected when it was armed,
  // or, armed with nothing selected (a download, the reply gate), the first
  // one selected for it. Another selection, or none, will not answer it, so
  // the send is dropped and the user told. A model that failed to come up
  // loses its selection (`switchToModel`), so that case lands here too: the
  // error itself outlives the failure, and would also drop a send that
  // starts the same model again. Declared before the send below, which
  // reads the same target in the same commit.
  const queuedTargetRef = useRef<string | null>(null)
  const selectionKey = selectedModel
    ? modelStopKey(selectedProvider, selectedModel.id)
    : null
  useEffect(() => {
    if (!queuedSend) {
      queuedTargetRef.current = null
      return
    }
    if (queuedTargetRef.current === null) {
      queuedTargetRef.current = selectionKey
      return
    }
    if (selectionKey === queuedTargetRef.current) return
    setQueuedSend(null)
    tellQueuedSendHeld(selectionKey ? 'modelChanged' : 'modelLost')
  }, [queuedSend, selectionKey, tellQueuedSendHeld])

  useEffect(() => {
    if (!queuedSend) return
    if (!canSendToSelectedModel) return
    // Dropped above in this same commit: the selection is not its model.
    if (
      queuedTargetRef.current !== null &&
      queuedTargetRef.current !== selectionKey
    )
      return

    setQueuedSend(null)
    setReplyGateOpen(false)
    // This composer completes the send (or drops it, below), so the root's
    // backup of it goes too.
    if (claimedRootSendRef.current) {
      useDeferredFirstSend.getState().clear(claimedRootSendRef.current)
      claimedRootSendRef.current = null
    }

    // The user may have cleared or rewritten the field while the model came up.
    // Whatever is in it now is what they meant; an empty field means they
    // changed their mind, and re-sending the old text would put words in.
    const pending = usePrompt.getState().getDraft(composerThreadKeyRef.current)
    if (!queuedSend.resumesStoppedModel) {
      captureReplyGateReady({
        branch: queuedSend.branch,
        outcome: queuedSend.outcome,
        readyInMs: Date.now() - queuedSend.openedAtMs,
        queuedMessageSent: pending.trim().length > 0,
        resolution: queuedSend.resolution,
      })
    }
    if (!pending.trim()) return
    void sendMessageRef.current(pending)
  }, [queuedSend, canSendToSelectedModel, selectionKey])

  // Nor will a model the user stops while the send waits — a Cancel on its
  // load, or a Stop (ATO-530). Only the change counts: a send made *to* a
  // stopped model is what lifts the stop, and must not be dropped by it.
  const wasStoppedByUserRef = useRef(selectedModelStoppedByUser)
  useEffect(() => {
    const becameStopped =
      selectedModelStoppedByUser && !wasStoppedByUserRef.current
    wasStoppedByUserRef.current = selectedModelStoppedByUser
    if (queuedSend && becameStopped) {
      setQueuedSend(null)
      tellQueuedSendHeld('modelStopped')
    }
  }, [queuedSend, selectedModelStoppedByUser, tellQueuedSendHeld])

  useEffect(() => {
    const handleFocusIn = () => {
      if (document.activeElement === textareaRef.current) {
        setIsFocused(true)
      }
    }

    const handleFocusOut = () => {
      if (document.activeElement !== textareaRef.current) {
        setIsFocused(false)
      }
    }

    document.addEventListener('focusin', handleFocusIn)
    document.addEventListener('focusout', handleFocusOut)

    return () => {
      document.removeEventListener('focusin', handleFocusIn)
      document.removeEventListener('focusout', handleFocusOut)
    }
  }, [])

  // Focus when component mounts
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.focus()
    }
  }, [])

  useEffect(() => {
    if (tooltipToolsAvailable && dropdownToolsAvailable) {
      setTooltipToolsAvailable(false)
    }
  }, [dropdownToolsAvailable, tooltipToolsAvailable])

  // Focus when thread changes
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.focus()
    }
  }, [currentThreadId])

  // Focus when streaming content finishes
  useEffect(() => {
    if (chatStatus !== 'submitted' && textareaRef.current) {
      // Small delay to ensure UI has updated
      setTimeout(() => {
        // Never yank the caret out of another field the user is typing in —
        // an inline message editor open in the transcript, for instance.
        const active = document.activeElement
        if (
          active &&
          active !== textareaRef.current &&
          (active.tagName === 'TEXTAREA' ||
            active.tagName === 'INPUT' ||
            (active as HTMLElement).isContentEditable)
        ) {
          return
        }
        textareaRef.current?.focus()
      }, 10)
    }
  }, [chatStatus])

  const stopStreaming = useCallback(
    (threadId: string) => {
      // Use onStop prop if available (AI SDK), otherwise use legacy abort
      if (onStop) {
        onStop()
      } else {
        abortControllers[threadId]?.abort()
      }
      cancelToolCall?.()
    },
    [abortControllers, cancelToolCall, onStop]
  )

  const fileInputRef = useRef<HTMLInputElement>(null)

  const processNewDocumentAttachments = useCallback(
    async (docs: Attachment[]) => {
      if (!docs.length || !currentThreadId) return
      setIsPreparingDocumentAttachments(true)

      try {
        const modelReady = await (async () => {
          if (!selectedModel?.id) return false
          if (activeModels.includes(selectedModel.id)) return true
          const isLocal =
            selectedProvider === 'llamacpp' ||
            selectedProvider === 'llamacpp-upstream' ||
            selectedProvider === 'atomic-prism' ||
            selectedProvider === 'mlx'
          if (!isLocal) return false
          try {
            const { switchToModel } = await import('@/utils/switchModel')
            await switchToModel({
              modelId: selectedModel.id,
              providerName: selectedProvider,
              serviceHub,
            })
            return (
              useAppState.getState().activeModels?.includes(selectedModel.id) ??
              false
            )
          } catch (err) {
            console.warn(
              'Failed to start model before attachment validation',
              err
            )
            return false
          }
        })()

        const modelContextLength = (() => {
          const ctx = selectedModel?.settings?.ctx_len?.controller_props?.value
          if (typeof ctx === 'number') return ctx
          if (typeof ctx === 'string') {
            const parsed = parseInt(ctx, 10)
            return Number.isFinite(parsed) ? parsed : undefined
          }
          return undefined
        })()

        const rawContextThreshold =
          typeof modelContextLength === 'number' && modelContextLength > 0
            ? Math.floor(
                modelContextLength *
                  (typeof autoInlineContextRatio === 'number'
                    ? autoInlineContextRatio
                    : 0.75)
              )
            : undefined

        const contextThreshold =
          typeof rawContextThreshold === 'number' &&
          Number.isFinite(rawContextThreshold) &&
          rawContextThreshold > 0
            ? rawContextThreshold
            : undefined

        const hasContextEstimate =
          modelReady &&
          typeof contextThreshold === 'number' &&
          Number.isFinite(contextThreshold) &&
          contextThreshold > 0
        const docsNeedingPrompt = docs.filter((doc) => {
          if (doc.processed || doc.injectionMode) return false
          const preference = doc.parseMode ?? parsePreference
          return (
            preference === 'prompt' ||
            (preference === 'auto' && !hasContextEstimate)
          )
        })

        // Map to store individual choices for each document
        const docChoices = new Map<string, 'inline' | 'embeddings'>()

        if (docsNeedingPrompt.length > 0) {
          // Ask for each file individually
          for (let i = 0; i < docsNeedingPrompt.length; i++) {
            const doc = docsNeedingPrompt[i]
            const choice = await useAttachmentIngestionPrompt
              .getState()
              .showPrompt(
                doc,
                ATTACHMENT_AUTO_INLINE_FALLBACK_BYTES,
                i,
                docsNeedingPrompt.length
              )

            if (!choice) {
              // User cancelled - remove all pending docs
              setAttachmentsForThread(attachmentsKey, (prev) =>
                prev.filter(
                  (att) =>
                    !docsNeedingPrompt.some(
                      (doc) => doc.path && att.path && doc.path === att.path
                    )
                )
              )
              return
            }

            // Store the choice for this specific document
            if (doc.path) {
              docChoices.set(doc.path, choice)
            }
          }
        }

        const estimateTokens = async (
          text: string
        ): Promise<number | undefined> => {
          try {
            if (!selectedModel?.id || !modelReady) return undefined
            const tokenCount = await serviceHub
              .models()
              .getTokensCount(selectedModel.id, [
                {
                  id: 'inline-attachment',
                  object: 'thread.message',
                  thread_id: currentThreadId,
                  role: 'user',
                  content: [
                    {
                      type: ContentType.Text,
                      text: { value: text, annotations: [] },
                    },
                  ],
                  status: MessageStatus.Ready,
                  created_at: Date.now(),
                  completed_at: Date.now(),
                } as ThreadMessage,
              ])
            if (
              typeof tokenCount !== 'number' ||
              !Number.isFinite(tokenCount) ||
              tokenCount <= 0
            ) {
              return undefined
            }
            return tokenCount
          } catch (e) {
            console.debug('Failed to estimate tokens for attachment content', e)
            return undefined
          }
        }

        try {
          const { processedAttachments, hasEmbeddedDocuments } =
            await processAttachmentsForSend({
              attachments: docs,
              threadId: currentThreadId,
              serviceHub,
              selectedProvider,
              contextThreshold,
              estimateTokens,
              parsePreference,
              perFileChoices: docChoices.size > 0 ? docChoices : undefined,
              updateAttachmentProcessing,
            })

          if (processedAttachments.length > 0) {
            setAttachmentsForThread(attachmentsKey, (prev) =>
              prev.map((att) => {
                const match = processedAttachments.find(
                  (p) => p.path && att.path && p.path === att.path
                )
                return match ? { ...att, ...match } : att
              })
            )
          }

          if (hasEmbeddedDocuments) {
            useThreads.getState().updateThread(currentThreadId, {
              metadata: { hasDocuments: true },
            })
          }
        } catch (e) {
          console.error('Failed to process attachments:', e)
        }
      } finally {
        setIsPreparingDocumentAttachments(false)
      }
    },
    [
      ATTACHMENT_AUTO_INLINE_FALLBACK_BYTES,
      attachmentsKey,
      autoInlineContextRatio,
      activeModels,
      currentThreadId,
      parsePreference,
      selectedModel?.id,
      selectedModel?.settings?.ctx_len?.controller_props?.value,
      selectedProvider,
      serviceHub,
      setAttachmentsForThread,
      updateAttachmentProcessing,
    ]
  )

  const ingestDocumentPaths = useCallback(
    async (paths: readonly string[]) => {
      if (!paths.length) return
      try {
        const preparedAttachments: Attachment[] = []
        for (const p of paths) {
          const name = p.split(/[\\/]/).pop() || p
          const fileType = name.split('.').pop()?.toLowerCase()
          let size: number | undefined = undefined
          try {
            const stat = await fs.fileStat(p)
            size = stat?.size ? Number(stat.size) : undefined
          } catch (e) {
            console.warn('Failed to read file size for', p, e)
          }
          preparedAttachments.push(
            createDocumentAttachment({
              name,
              path: p,
              fileType,
              size,
              parseMode: parsePreference,
            })
          )
        }

        const maxFileSizeBytes =
          typeof maxFileSizeMB === 'number' && maxFileSizeMB > 0
            ? maxFileSizeMB * 1024 * 1024
            : undefined

        if (maxFileSizeBytes !== undefined) {
          const hasOversized = preparedAttachments.some(
            (att) => typeof att.size === 'number' && att.size > maxFileSizeBytes
          )
          if (hasOversized) {
            toast.error('File too large', {
              description: `One or more files exceed the ${maxFileSizeMB}MB limit`,
            })
            return
          }
        }

        let duplicates: string[] = []
        let newDocAttachments: Attachment[] = []

        setAttachmentsForThread(attachmentsKey, (currentAttachments) => {
          const existingPaths = new Set(
            currentAttachments
              .filter((a) => a.type === 'document' && a.path)
              .map((a) => a.path)
          )

          duplicates = []
          newDocAttachments = []

          for (const att of preparedAttachments) {
            if (existingPaths.has(att.path)) {
              duplicates.push(att.name)
              continue
            }
            newDocAttachments.push(att)
          }

          return newDocAttachments.length > 0
            ? [...currentAttachments, ...newDocAttachments]
            : currentAttachments
        })

        if (duplicates.length > 0) {
          toast.warning('Files already attached', {
            description: `${duplicates.join(', ')} ${duplicates.length === 1 ? 'is' : 'are'} already in the list`,
          })
        }

        if (newDocAttachments.length > 0) {
          if (mode !== 'agent') await processNewDocumentAttachments(newDocAttachments)
        }
      } catch (e) {
        console.error('Failed to attach documents:', e)
        const desc = e instanceof Error ? e.message : JSON.stringify(e)
        toast.error('Failed to attach documents', { description: desc })
      }
    },
    [
      attachmentsKey,
      maxFileSizeMB,
      parsePreference,
      processNewDocumentAttachments,
      mode,
      setAttachmentsForThread,
    ]
  )

  const handleRemoveAttachment = async (indexToRemove: number) => {
    const attachmentToRemove = attachments[indexToRemove]

    // If attachment was ingested (has an ID), delete it from the backend
    if (attachmentToRemove?.id && currentThreadId) {
      try {
        if (attachmentToRemove.type === 'document') {
          const vectorDBExtension = ExtensionManager.getInstance().get(
            ExtensionTypeEnum.VectorDB
          ) as VectorDBExtension | undefined

          if (vectorDBExtension?.deleteFile) {
            await vectorDBExtension.deleteFile(
              currentThreadId,
              attachmentToRemove.id
            )
          }
        }
      } catch (error) {
        console.error('Failed to delete attachment from backend:', error)
        toast.error('Failed to remove attachment', {
          description: error instanceof Error ? error.message : String(error),
        })
        return
      }
    }

    setAttachmentsForThread(attachmentsKey, (prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    )
  }

  const handleRetryAttachment = async (indexToRetry: number) => {
    const att = attachments[indexToRetry]
    if (!att || att.type !== 'document' || !att.error) return

    const cleaned: Attachment = {
      ...att,
      error: undefined,
      processing: true,
      processed: false,
    }

    setAttachmentsForThread(attachmentsKey, (prev) =>
      prev.map((a, i) => (i === indexToRetry ? cleaned : a))
    )

    await processNewDocumentAttachments([cleaned])
  }

  const embeddingModelStatusText = useMemo(() => {
    if (!hasPendingDocumentAttachments || !isEmbeddingModelDownloading) {
      return undefined
    }

    const percent =
      typeof embeddingModelDownload?.progress === 'number'
        ? Math.round(embeddingModelDownload.progress * 100)
        : undefined
    const transferred = formatBytes(embeddingModelDownload?.current)
    const total = formatBytes(embeddingModelDownload?.total)
    const sizeLabel =
      transferred && total
        ? `${transferred} / ${total}`
        : total || transferred || undefined

    const details = [
      percent !== undefined ? `${percent}%` : undefined,
      sizeLabel,
    ]
      .filter(Boolean)
      .join(' · ')

    return details
      ? `Downloading embedding model ${EMBEDDING_MODEL_ID}... ${details}`
      : `Downloading embedding model ${EMBEDDING_MODEL_ID}...`
  }, [
    embeddingModelDownload,
    hasPendingDocumentAttachments,
    isEmbeddingModelDownloading,
  ])

  const hashBase64 = async (base64: string): Promise<string> => {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    const hashBuffer = await crypto.subtle.digest('SHA-256', bytes)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  const IMAGE_MAX_SIZE_MB = 10
  const IMAGE_MAX_SIZE_BYTES = IMAGE_MAX_SIZE_MB * 1024 * 1024
  // Raw on-disk ceiling for an image read by path. Deliberately above
  // IMAGE_MAX_SIZE_BYTES: the limit applies after downscaling, and a big PNG
  // often shrinks under it (the File path behaves the same way).
  const IMAGE_MAX_READ_BYTES = 64 * 1024 * 1024
  const IMAGE_ALLOWED_MIME_TYPES = [
    'image/jpg',
    'image/jpeg',
    'image/png',
    'image/webp',
  ]

  type ImageValidationOutcome = {
    candidates: Attachment[]
    oversized: string[]
    invalidType: string[]
    /**
     * Files of an accepted type that could not be read from disk. Kept apart
     * from `invalidType`: reporting a read failure as "invalid file type" sent
     * people hunting for the wrong problem (#261).
     */
    readFailed: string[]
  }

  const prepareImageAttachmentsFromFiles = async (
    files: readonly File[]
  ): Promise<ImageValidationOutcome> => {
    const oversized: string[] = []
    const invalidType: string[] = []
    const readFailed: string[] = []
    const validFiles: File[] = []

    for (const file of files) {
      const detectedType = file.type || getFileTypeFromExtension(file.name)
      const actualType = getFileTypeFromExtension(file.name) || detectedType
      if (!IMAGE_ALLOWED_MIME_TYPES.includes(actualType)) {
        invalidType.push(file.name)
        continue
      }
      validFiles.push(file)
    }

    const candidates: Attachment[] = []
    for (const file of validFiles) {
      const detectedType = file.type || getFileTypeFromExtension(file.name)
      const actualType = getFileTypeFromExtension(file.name) || detectedType

      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = reader.result
          resolve(typeof result === 'string' ? result : null)
        }
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(file)
      })
      if (!dataUrl) continue

      // Downscale oversized images before they enter the conversation so they
      // don't flood the model's context (see "Max image size" setting).
      const downscaled = await downscaleImageDataUrl(
        dataUrl,
        maxImageSizePx,
        actualType
      )

      const size = downscaled?.size ?? file.size
      if (size > IMAGE_MAX_SIZE_BYTES) {
        oversized.push(file.name)
        continue
      }

      candidates.push(
        createImageAttachment({
          name: file.name,
          size,
          mimeType: downscaled?.mimeType ?? actualType,
          base64: downscaled?.base64 ?? dataUrl.split(',')[1] ?? '',
          dataUrl: downscaled?.dataUrl ?? dataUrl,
        })
      )
    }

    return { candidates, oversized, invalidType, readFailed }
  }

  const prepareImageAttachmentsFromPaths = async (
    paths: readonly string[]
  ): Promise<ImageValidationOutcome> => {
    const oversized: string[] = []
    const invalidType: string[] = []
    const readFailed: string[] = []
    const candidates: Attachment[] = []

    for (const p of paths) {
      const ext = (p.split(/[\\/]/).pop()?.split('.').pop() || '').toLowerCase()
      if (!IMAGE_EXTENSIONS.has(ext)) {
        invalidType.push(p.split(/[\\/]/).pop() || p)
        continue
      }
      try {
        const att = await readImageAttachmentFromPath(p, {
          maxBytes: IMAGE_MAX_READ_BYTES,
        })
        // Downscale oversized images so they don't flood the model's context.
        if (att.dataUrl) {
          const downscaled = await downscaleImageDataUrl(
            att.dataUrl,
            maxImageSizePx,
            att.mimeType
          )
          if (downscaled) {
            att.dataUrl = downscaled.dataUrl
            att.base64 = downscaled.base64
            att.mimeType = downscaled.mimeType
            att.size = downscaled.size
          }
        }
        if (typeof att.size === 'number' && att.size > IMAGE_MAX_SIZE_BYTES) {
          oversized.push(att.name)
          continue
        }
        candidates.push(att)
      } catch (e) {
        const fileName = p.split(/[\\/]/).pop() || p
        if (e instanceof FileTooLargeError) {
          oversized.push(fileName)
          continue
        }
        console.error('Failed to read dropped image', p, e)
        readFailed.push(fileName)
      }
    }

    return { candidates, oversized, invalidType, readFailed }
  }

  const commitImageAttachments = async (
    outcome: ImageValidationOutcome
  ): Promise<void> => {
    const { candidates, oversized, invalidType, readFailed } = outcome

    for (const att of candidates) {
      if (att.base64) {
        att.contentHash = await hashBase64(att.base64)
      }
    }

    const currentAttachments = useChatAttachments
      .getState()
      .getAttachments(attachmentsKey)

    const existingImageHashes = new Set<string>()
    const existingImageNames = new Set<string>()
    for (const a of currentAttachments) {
      if (a.type !== 'image') continue
      if (a.contentHash) {
        existingImageHashes.add(a.contentHash)
      } else if (a.base64) {
        existingImageHashes.add(await hashBase64(a.base64))
      } else {
        existingImageNames.add(a.name)
      }
    }

    const duplicates: string[] = []
    const newFiles: Attachment[] = []
    const seenHashesInBatch = new Set<string>()
    for (const att of candidates) {
      const hash = att.contentHash
      const isDuplicateByContent =
        hash && (existingImageHashes.has(hash) || seenHashesInBatch.has(hash))
      const isDuplicateByName = existingImageNames.has(att.name)
      if (isDuplicateByContent || isDuplicateByName) {
        duplicates.push(att.name)
        continue
      }
      if (hash) {
        seenHashesInBatch.add(hash)
      }
      newFiles.push(att)
    }

    setAttachmentsForThread(attachmentsKey, (prev) =>
      newFiles.length > 0 ? [...prev, ...newFiles] : prev
    )

    if (currentThreadId && newFiles.length > 0) {
      void (async () => {
        for (const img of newFiles) {
          const matchImg = (a: Attachment) =>
            a.type === 'image' &&
            (img.contentHash
              ? a.contentHash === img.contentHash
              : a.name === img.name)

          try {
            setAttachmentsForThread(attachmentsKey, (prev) =>
              prev.map((a) => (matchImg(a) ? { ...a, processing: true } : a))
            )

            const result = await serviceHub
              .uploads()
              .ingestImage(currentThreadId, img)

            if (result?.id) {
              setAttachmentsForThread(attachmentsKey, (prev) =>
                prev.map((a) =>
                  matchImg(a)
                    ? {
                        ...a,
                        processing: false,
                        processed: true,
                        id: result.id,
                      }
                    : a
                )
              )
            } else {
              throw new Error('No ID returned from image ingestion')
            }
          } catch (error) {
            console.error('Failed to ingest image:', error)
            setAttachmentsForThread(attachmentsKey, (prev) =>
              prev.filter((a) => !matchImg(a))
            )
            toast.error(`Failed to ingest ${img.name}`, {
              description:
                error instanceof Error ? error.message : String(error),
            })
          }
        }
      })()
    }

    if (duplicates.length > 0) {
      toast.warning('Some images already attached', {
        description: `${duplicates.join(', ')} ${duplicates.length === 1 ? 'is' : 'are'} already in the list`,
      })
    }

    const errors: string[] = []
    if (oversized.length > 0) {
      errors.push(
        oversized
          .map((fileName) =>
            t('common:errors.fileTooLargeDescription', {
              fileName,
              maxFileSizeMB: IMAGE_MAX_SIZE_MB,
            })
          )
          .join(', ')
      )
    }

    if (invalidType.length > 0) {
      errors.push(
        `Invalid file type${invalidType.length > 1 ? 's' : ''} (only JPEG, JPG, PNG, WEBP allowed): ${invalidType.join(', ')}`
      )
    }

    if (readFailed.length > 0) {
      errors.push(
        readFailed
          .map((fileName) =>
            t('common:errors.fileReadFailedDescription', { fileName })
          )
          .join(', ')
      )
    }

    if (errors.length > 0) {
      const report = onInputError ?? setMessage
      report(errors.join(' | '))
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    } else {
      setMessage('')
    }
  }

  const processImageFiles = async (files: File[]) => {
    const outcome = await prepareImageAttachmentsFromFiles(files)
    await commitImageAttachments(outcome)
  }

  const ingestImagePaths = async (paths: readonly string[]) => {
    const outcome = await prepareImageAttachmentsFromPaths(paths)
    await commitImageAttachments(outcome)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files

    if (files && files.length > 0) {
      void processImageFiles(Array.from(files))

      // Reset the file input value to allow re-uploading the same file
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }

    if (textareaRef.current) {
      textareaRef.current.focus()
    }
  }

  // --- Audio attachments (omni/audio-capable models) -----------------------
  // Audio mirrors the image attachment pipeline (validate → read as base64 →
  // commit to the per-thread chip store) but is never downscaled/transcoded,
  // and is forwarded to the model as an `input_audio` content part rather than
  // an `image_url` file part (handled in the MLX transport).
  const AUDIO_MAX_SIZE_BYTES = 25 * 1024 * 1024
  const AUDIO_WARN_DURATION_SECONDS = 90
  const AUDIO_ALLOWED_MIME_TYPES = [
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
  ]

  const prepareAudioAttachmentsFromFiles = async (
    files: readonly File[]
  ): Promise<ImageValidationOutcome> => {
    const oversized: string[] = []
    const invalidType: string[] = []
    const readFailed: string[] = []
    const candidates: Attachment[] = []

    for (const file of files) {
      if (file.size > AUDIO_MAX_SIZE_BYTES) {
        oversized.push(file.name)
        continue
      }
      const mimeType = audioMimeTypeFromExtension(file.name) || file.type
      if (!AUDIO_ALLOWED_MIME_TYPES.includes(mimeType)) {
        invalidType.push(file.name)
        continue
      }

      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = reader.result
          resolve(typeof result === 'string' ? result : null)
        }
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(file)
      })
      if (!dataUrl) continue

      candidates.push(
        createAudioAttachment({
          name: file.name,
          size: file.size,
          mimeType,
          base64: dataUrl.split(',')[1] ?? '',
          dataUrl,
        })
      )
    }

    return { candidates, oversized, invalidType, readFailed }
  }

  const prepareAudioAttachmentsFromPaths = async (
    paths: readonly string[]
  ): Promise<ImageValidationOutcome> => {
    const oversized: string[] = []
    const invalidType: string[] = []
    const readFailed: string[] = []
    const candidates: Attachment[] = []

    for (const p of paths) {
      const ext = (p.split(/[\\/]/).pop()?.split('.').pop() || '').toLowerCase()
      if (!AUDIO_EXTENSIONS.has(ext)) {
        invalidType.push(p.split(/[\\/]/).pop() || p)
        continue
      }
      try {
        const att = await readAudioAttachmentFromPath(p, {
          maxBytes: AUDIO_MAX_SIZE_BYTES,
        })
        if (typeof att.size === 'number' && att.size > AUDIO_MAX_SIZE_BYTES) {
          oversized.push(att.name)
          continue
        }
        candidates.push(att)
      } catch (e) {
        const fileName = p.split(/[\\/]/).pop() || p
        if (e instanceof FileTooLargeError) {
          oversized.push(fileName)
          continue
        }
        console.error('Failed to read dropped audio', p, e)
        readFailed.push(fileName)
      }
    }

    return { candidates, oversized, invalidType, readFailed }
  }

  const commitAudioAttachments = async (
    outcome: ImageValidationOutcome
  ): Promise<void> => {
    const { candidates, oversized, invalidType, readFailed } = outcome

    // Audio payloads are large (a 20MB FLAC is a ~27MB base64 string). Hashing
    // that on the main thread blocks the attach. Dedup by name+size instead —
    // cheap and more than precise enough for audio files.
    const audioKey = (a: Attachment) => `${a.name}:${a.size ?? 0}`

    // Use the live key ref, not the captured `attachmentsKey`. A callback that
    // outlives its render (the file picker awaiting the user, a drop listener)
    // holds a commit closure bound to an older key — at mount, `__new-thread__`;
    // writing there made the chip only appear after a remount transferred it to
    // the real thread key.
    const targetKey = attachmentsKeyRef.current

    const currentAttachments = useChatAttachments
      .getState()
      .getAttachments(targetKey)

    const existingKeys = new Set<string>()
    for (const a of currentAttachments) {
      if (a.type !== 'audio') continue
      existingKeys.add(audioKey(a))
    }

    const duplicates: string[] = []
    const newFiles: Attachment[] = []
    const seenKeysInBatch = new Set<string>()
    for (const att of candidates) {
      const key = audioKey(att)
      if (existingKeys.has(key) || seenKeysInBatch.has(key)) {
        duplicates.push(att.name)
        continue
      }
      seenKeysInBatch.add(key)
      newFiles.push(att)
    }

    setAttachmentsForThread(targetKey, (prev) =>
      newFiles.length > 0 ? [...prev, ...newFiles] : prev
    )

    // Soft warning for long clips: local omni models (e.g. gemma-3n) get very
    // slow / time out on multi-minute audio. We don't block the attach — just
    // warn — so the user understands a timeout is likely before sending.
    if (newFiles.length > 0) {
      void (async () => {
        const longClips: string[] = []
        for (const att of newFiles) {
          const previewSrc =
            att.dataUrl ??
            (att.base64 && att.mimeType
              ? `data:${att.mimeType};base64,${att.base64}`
              : '')
          if (!previewSrc) continue
          const seconds = await getAudioDurationSeconds(previewSrc)
          if (seconds > AUDIO_WARN_DURATION_SECONDS) longClips.push(att.name)
        }
        if (longClips.length > 0) {
          toast.warning('Long audio may time out', {
            description: `${longClips.join(', ')} ${
              longClips.length === 1 ? 'is' : 'are'
            } longer than ${AUDIO_WARN_DURATION_SECONDS}s — local models may respond slowly or time out.`,
          })
        }
      })()
    }

    const errors: string[] = []
    if (oversized.length > 0) {
      errors.push(
        `${oversized.join(', ')} exceeds the ${Math.round(
          AUDIO_MAX_SIZE_BYTES / (1024 * 1024)
        )}MB audio limit`
      )
    }
    if (invalidType.length > 0) {
      errors.push(`${invalidType.join(', ')} is not a supported audio file`)
    }
    if (readFailed.length > 0) {
      errors.push(
        readFailed
          .map((fileName) =>
            t('common:errors.fileReadFailedDescription', { fileName })
          )
          .join(', ')
      )
    }
    if (duplicates.length > 0) {
      toast.info(
        `${duplicates.join(', ')} ${duplicates.length === 1 ? 'is' : 'are'} already attached`
      )
    }
    if (errors.length > 0) {
      toast.error('Could not attach audio', { description: errors.join(' | ') })
    }
  }

  const processAudioFiles = async (files: File[]) => {
    const outcome = await prepareAudioAttachmentsFromFiles(files)
    await commitAudioAttachments(outcome)
  }

  const ingestAudioPaths = async (paths: readonly string[]) => {
    const outcome = await prepareAudioAttachmentsFromPaths(paths)
    await commitAudioAttachments(outcome)
  }

  // Video is only referenced by path: nothing is read, parsed or indexed, so
  // the document size limit and model checks do not apply.
  const ingestVideoPaths = async (paths: readonly string[]) => {
    const prepared: Attachment[] = []
    for (const p of paths) {
      const name = p.split(/[\\/]/).pop() || p
      const fileType = name.split('.').pop()?.toLowerCase()
      let size: number | undefined
      try {
        const stat = await fs.fileStat(p)
        size = stat?.size ? Number(stat.size) : undefined
      } catch (e) {
        console.warn('Failed to read file size for', p, e)
      }
      prepared.push(
        createVideoAttachment({
          name,
          path: p,
          fileType,
          mimeType: attachmentPreviewMediaType(name, fileType),
          size,
        })
      )
    }

    let duplicates: string[] = []
    setAttachmentsForThread(attachmentsKey, (current) => {
      const existingPaths = new Set(
        current.filter((a) => a.type === 'video').map((a) => a.path)
      )
      duplicates = prepared
        .filter((att) => existingPaths.has(att.path))
        .map((att) => att.name)
      const fresh = prepared.filter((att) => !existingPaths.has(att.path))
      return fresh.length > 0 ? [...current, ...fresh] : current
    })

    if (duplicates.length > 0) {
      toast.warning('Files already attached', {
        description: `${duplicates.join(', ')} ${duplicates.length === 1 ? 'is' : 'are'} already in the list`,
      })
    }
  }

  const handleVisionModelDownloadComplete = useCallback(
    (modelId: string) => {
      setShowVisionModelPrompt(false)

      try {
        localStorage.setItem(
          localStorageKey.lastUsedModel,
          JSON.stringify({
            provider: LOCAL_LLAMACPP_PROVIDER,
            model: modelId,
          })
        )
      } catch {
        // Ignore localStorage errors
      }

      setTimeout(() => {
        // `getProviderByName('llamacpp')` is alias-aware on Windows and
        // returns the upstream provider, but `updateProvider` is not — so
        // we must address the canonical id for the platform here, otherwise
        // the vision capability is never persisted on Windows.
        const provider = getProviderByName(LOCAL_LLAMACPP_PROVIDER)
        if (provider) {
          const modelIndex = provider.models.findIndex((m) => m.id === modelId)
          if (modelIndex !== -1) {
            const model = provider.models[modelIndex]
            const capabilities = model.capabilities || []

            if (!capabilities.includes('vision')) {
              const updatedModels = [...provider.models]
              updatedModels[modelIndex] = {
                ...model,
                capabilities: [...capabilities, 'vision'],
              }
              updateProvider(LOCAL_LLAMACPP_PROVIDER, {
                models: updatedModels,
              })
            }
          }
        }

        selectModelProvider(LOCAL_LLAMACPP_PROVIDER, modelId)
        updateCurrentThreadModel({
          id: modelId,
          provider: LOCAL_LLAMACPP_PROVIDER,
        })
      }, 500)
    },
    [
      selectModelProvider,
      getProviderByName,
      updateProvider,
      updateCurrentThreadModel,
    ]
  )

  const handleTauriDrop = (
    paths: string[],
    options: AttachRouteOptions = {}
  ) => {
    if (!attachmentsEnabled) {
      toast.info('Attachments are disabled in Settings')
      return
    }
    const { images, audio, videos, docs, unsupported } =
      classifyDroppedPaths(paths)

    if (unsupported.length > 0) {
      const names = unsupported.map((p) => p.split(/[\\/]/).pop() || p)
      toast.warning('Unsupported file type', {
        description: `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} not supported`,
      })
    }

    if (images.length > 0) {
      if (!hasMmproj) {
        if (options.onImagesNeedVision) {
          options.onImagesNeedVision()
        } else {
          toast.error('Vision model required', {
            description: 'Select a model with vision support to attach images.',
          })
        }
      } else {
        void ingestImagePaths(images)
      }
    }

    if (mode === 'agent') {
      const text = docs.filter(path => agentTextExtensions.includes(path.split('.').pop()?.toLowerCase() ?? ''))
      if (audio.length || videos.length || text.length !== docs.length) toast.info(t('chat:pi.imageOnly'))
      if (text.length) void ingestDocumentPaths(text)
      return
    }

    if (audio.length > 0) {
      if (!hasAudio) {
        toast.error('Audio model required', {
          description: 'Select a model with audio support to attach audio.',
        })
      } else {
        void ingestAudioPaths(audio)
      }
    }

    if (videos.length > 0) {
      void ingestVideoPaths(videos)
    }

    if (docs.length > 0) {
      void ingestDocumentPaths(docs)
    }
  }

  useTauriDragDrop({
    enabled: attachmentsEnabled,
    onDragOver: () => setIsDragOver(true),
    onDragLeave: () => setIsDragOver(false),
    onDrop: handleTauriDrop,
  })

  const requestVisionModel = () => setShowVisionModelPrompt(true)

  // The paperclip: one native picker for every supported file, whose
  // selection is routed exactly like a drop of the same files.
  const handleAttachClick = async () => {
    if (!attachmentsEnabled) {
      toast.info('Attachments are disabled in Settings')
      return
    }
    if (!isPlatformTauri()) {
      // The web build has no native dialog and no file paths.
      fileInputRef.current?.click()
      return
    }
    try {
      const selection = await serviceHub.dialog().open({
        multiple: true,
        filters: [
          {
            name: t('chat:composer.supportedFiles'),
            extensions: mode === 'agent' ? ['png', 'jpg', 'jpeg', 'gif', 'webp', ...agentTextExtensions] : ATTACHABLE_EXTENSIONS,
          },
        ],
      })
      if (!selection) return
      handleTauriDrop(Array.isArray(selection) ? selection : [selection], {
        onImagesNeedVision: requestVisionModel,
      })
    } catch (e) {
      console.error('Failed to open the file dialog:', e)
      const desc = e instanceof Error ? e.message : JSON.stringify(e)
      toast.error(t('chat:composer.attachFailed'), { description: desc })
    } finally {
      textareaRef.current?.focus()
    }
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (attachmentsEnabled) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // Only set dragOver to false if we're leaving the drop zone entirely
    const relatedTarget = e.relatedTarget as Node | null
    if (!relatedTarget || !e.currentTarget.contains(relatedTarget)) {
      setIsDragOver(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (attachmentsEnabled) {
      setIsDragOver(true)
    }
  }

  // Files handed over by the browser — an HTML5 drop, or the paperclip's file
  // input on the web build — as File objects without a path on disk. Images
  // and audio are read in place; documents need a path for retrieval, which
  // only the desktop app has.
  const routeBrowserFiles = (
    fileArr: File[],
    options: AttachRouteOptions = {}
  ) => {
    const imageFiles = fileArr.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      return IMAGE_EXTENSIONS.has(ext) || f.type.startsWith('image/')
    })
    const audioFiles = fileArr.filter((f) => {
      if (imageFiles.includes(f)) return false
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      return AUDIO_EXTENSIONS.has(ext) || f.type.startsWith('audio/')
    })
    const otherFiles = fileArr.filter(
      (f) => !imageFiles.includes(f) && !audioFiles.includes(f)
    )

    if (mode === 'agent' && (audioFiles.length || otherFiles.length)) {
      toast.info(t('chat:pi.imageOnly'))
      if (imageFiles.length) routeBrowserFiles(imageFiles, options)
      return
    }

    if (otherFiles.length > 0) {
      const names = otherFiles.map((f) => f.name)
      toast.warning('Documents need the desktop app', {
        description: `${names.join(', ')} - attach documents in the desktop app.`,
      })
    }

    if (audioFiles.length > 0) {
      if (!hasAudio) {
        toast.error('Audio model required', {
          description: 'Select a model with audio support to attach audio.',
        })
      } else {
        void processAudioFiles(audioFiles)
      }
    }

    if (imageFiles.length === 0) return

    if (!hasMmproj) {
      if (options.onImagesNeedVision) {
        options.onImagesNeedVision()
        return
      }
      toast.error('Vision model required', {
        description: 'Select a model with vision support to attach images.',
      })
      return
    }

    void processImageFiles(imageFiles)
  }

  const handleBrowserFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    // Cleared so picking the same file again still fires a change.
    e.target.value = ''
    if (files.length > 0) {
      routeBrowserFiles(files, { onImagesNeedVision: requestVisionModel })
    }
    textareaRef.current?.focus()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)

    if (!attachmentsEnabled) return

    // NOTE: in Tauri with `dragDropEnabled: true` the WebView never delivers
    // file drops as HTML5 events — they all flow through `useTauriDragDrop`.
    // This handler still runs on the web build and on Tauri builds where the
    // config change has not yet been picked up by the running binary.
    if (!e.dataTransfer) {
      console.warn('No dataTransfer available in drop event')
      return
    }

    const files = e.dataTransfer.files
    if (!files || files.length === 0) return

    routeBrowserFiles(Array.from(files))
  }

  const handlePaste = async (e: React.ClipboardEvent) => {
    // Only process images if model supports mmproj
    if (hasMmproj) {
      const clipboardItems = e.clipboardData?.items
      let hasProcessedImage = false

      // Try clipboardData.items first (traditional method)
      if (clipboardItems && clipboardItems.length > 0) {
        const imageItems = Array.from(clipboardItems).filter((item) =>
          item.type.startsWith('image/')
        )

        if (imageItems.length > 0) {
          e.preventDefault()

          const files: File[] = []
          let processedCount = 0

          imageItems.forEach((item) => {
            const file = item.getAsFile()
            if (file) {
              files.push(file)
            }
            processedCount++

            // When all items are processed, handle the valid files
            if (processedCount === imageItems.length) {
              if (files.length > 0) {
                const syntheticEvent = {
                  target: {
                    files: files,
                  },
                } as unknown as React.ChangeEvent<HTMLInputElement>

                handleFileChange(syntheticEvent)
                hasProcessedImage = true
              }
            }
          })

          // If we found image items but couldn't get files, fall through to modern API
          if (processedCount === imageItems.length && !hasProcessedImage) {
            // Continue to modern clipboard API fallback below
          } else {
            return // Successfully processed with traditional method
          }
        }
      }

      // Modern Clipboard API fallback (for Linux, images copied from web, etc.)
      if (
        navigator.clipboard &&
        'read' in navigator.clipboard &&
        !hasProcessedImage
      ) {
        try {
          const clipboardContents = await navigator.clipboard.read()
          const files: File[] = []

          for (const item of clipboardContents) {
            const imageTypes = item.types.filter((type) =>
              type.startsWith('image/')
            )

            for (const type of imageTypes) {
              try {
                const blob = await item.getType(type)
                // Convert blob to File with better naming
                const extension = type.split('/')[1] || 'png'
                const file = new File(
                  [blob],
                  `pasted-image-${Date.now()}.${extension}`,
                  { type }
                )
                files.push(file)
              } catch (error) {
                console.error('Error reading clipboard item:', error)
              }
            }
          }

          if (files.length > 0) {
            e.preventDefault()
            const syntheticEvent = {
              target: {
                files: files,
              },
            } as unknown as React.ChangeEvent<HTMLInputElement>

            handleFileChange(syntheticEvent)
            return
          }
        } catch (error) {
          console.error('Clipboard API access failed:', error)
        }
      }

      // If we reach here, no image was found - allow normal text pasting to continue
      console.log(
        'No image data found in clipboard, allowing normal text paste'
      )
    }
    // If hasMmproj is false or no images found, allow normal text pasting to continue
  }

  const isStreaming = chatStatus === 'submitted' || chatStatus === 'streaming'
  const canSteer = mode === 'agent' && chatStatus === 'streaming'
  // Keep the stop button under the pointer as dictated words arrive.
  const showSendControl = isStreaming || (standardLayout && isVoiceActive
    ? Boolean(voiceAnchor?.before.trim() || voiceAnchor?.after.trim())
    : Boolean(prompt.trim()))
  const deliveryMenu = standardLayout && canSteer && Boolean(prompt.trim())

  const multiline = useHomeMultiline(textareaRef, standardLayout && !startView, prompt)
  const startLocked = Boolean(
    isVoiceActive || planModeLocked || queuedSend || setupSend || isPreparingDocumentAttachments
  )
  const sendBlocked = incompatibleFiles || Boolean(startView && planModeLocked)
  const showToolLabels =
    standardLayout && (!compactComposer || (!startView && mode === 'agent'))
  const modePlaceholder = startView && !reviewingPlan && !isVoiceActive
  const toolsLabel = t('common:tools')
  const SendIcon = standardLayout ? ArrowUp : ArrowRight
  const sendActionClass = standardLayout
    ? 'relative hit-area-40 rounded-full'
    : COMPOSER_SEND_ACTION
  const attachButton = standardLayout ? (
    <ComposerPlusMenu
      className={COMPOSER_ICON_ACTION}
      onAttach={handleAttachClick}
      initialMessage={isDraftComposer}
      projectId={packageProject}
      threadId={threadId}
      searchSupported={showToolControls}
      agentPlan={
        mode === 'agent'
          ? {
              enabled: planning,
              locked: planModeLocked || isStreaming,
              onChange: (enabled) => setPlanMode(modeKey, enabled),
            }
          : undefined
      }
      ingesting={ingestingDocs}
      disabled={isStreaming}
      chipSlot={chipSlot}
      compact={compactComposer}
    />
  ) : mode === 'agent' ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className={COMPOSER_ICON_ACTION}
          aria-label={t('chat:pi.composerActions')}
        >
          <IconPlus size={18} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top">
        <DropdownMenuItem
          onSelect={() => void handleAttachClick()}
        >
          <IconPaperclip size={16} />
          {t('chat:composer.attachFiles')}
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem
          className="pl-2 pr-8 [&>span.absolute]:left-auto [&>span.absolute]:right-2"
          checked={planning}
          disabled={planModeLocked || isStreaming}
          onCheckedChange={(checked) =>
            setPlanMode(modeKey, checked)
          }
        >
          <IconBulb size={16} aria-hidden />
          {t('chat:pi.planMode')}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className={COMPOSER_ICON_ACTION}
          aria-label={t('chat:composer.attachFiles')}
          data-testid="composer-attach"
          onClick={() => void handleAttachClick()}
        >
          {ingestingDocs ? (
            <IconLoader2
              size={18}
              className="text-muted-foreground animate-spin"
            />
          ) : (
            <IconPaperclip
              size={18}
              className="text-muted-foreground"
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {t('chat:composer.attachFiles')}
      </TooltipContent>
    </Tooltip>
  )
  const sendActions = (
    <>
      {/* Beside Send, which is where users expect a microphone.
          Note this cluster has no streaming guard of its own (the
          left one does), so the disable is passed explicitly — and
          the toggle deliberately stays clickable while it is the one
          recording, or sending a message would strand an
          unstoppable recording. */}
      <VoiceInputToggle
        threadKey={composerThreadKey}
        captureAnchor={captureVoiceAnchor}
        disabled={isStreaming}
        className={cn(
          COMPOSER_ICON_ACTION,
          deliveryMenu && !isVoiceActive && 'hidden'
        )}
      />

      {/* Send shows once there is something to send, and Stop while
          a reply streams; an empty composer keeps the corner quiet.
          It grows from zero width so the pill and the microphone
          slide aside instead of jumping, and it is clipped only
          while it moves, so a focus ring is never cut off. */}
      <AnimatePresence initial={false}>
        {showSendControl && (
          <motion.div
            key="send"
            data-testid="send-control"
            className={cn(
              'flex shrink-0 items-center gap-1',
              standardLayout && 'home-send -mr-1 pr-1',
              sendControlMoving && 'overflow-hidden'
            )}
            initial={{ width: 0, opacity: 0, marginLeft: 0 }}
            animate={{ width: 'auto', opacity: 1, marginLeft: 8 }}
            exit={{ width: 0, opacity: 0, marginLeft: 0 }}
            transition={{
              duration: reducedMotion ? 0 : 0.24,
              ease: 'easeOut',
            }}
            onAnimationStart={() => setSendControlMoving(true)}
            onAnimationComplete={() => setSendControlMoving(false)}
          >
            {canSteer && prompt.trim() && (deliveryMenu || onFollowUp) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-full"
                    aria-label={t('chat:pi.sendOptions')}
                  >
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  side="top"
                  sideOffset={14}
                  className="chat-action-menu"
                >
                  {deliveryMenu && (
                    <DropdownMenuItem
                      disabled={isAttachmentPipelineBusy || blockSendUntilModelReady}
                      onSelect={() => void handleSendMessage(prompt)}
                    >
                      <ArrowUp />
                      {t('chat:pi.steer')}
                    </DropdownMenuItem>
                  )}
                  {onFollowUp && (
                    <DropdownMenuItem
                      disabled={isAttachmentPipelineBusy || blockSendUntilModelReady}
                      onSelect={() => void handleSendMessage(prompt, true)}
                    >
                      <ArrowRight />
                      {t('chat:pi.follow_up')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {isStreaming &&
              (standardLayout ||
                !canSteer ||
                !prompt.trim() ||
                Boolean(onFollowUp)) && (
                <Button
                  variant="destructive"
                  size="icon-sm"
                  className={sendActionClass}
                  aria-label={t('common:stop')}
                  onClick={() => {
                    if (mode === 'agent') onStop?.()
                    else if (currentThreadId)
                      stopStreaming(currentThreadId)
                  }}
                >
                  <IconPlayerStopFilled />
                </Button>
              )}
            {(!isStreaming || (!standardLayout && canSteer && prompt.trim())) &&
              (needsReplyModel ? (
                // Nothing is selected. When pressing Send would start
                // a model, the button says which one and looks like
                // Send, because it is: it loads that model and sends
                // (ATO-461). Only when nothing resolves does it read
                // as a choice — and then pressing it opens the choice.
                // A control labelled as a choice must never send
                // (AC-02).
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant={
                        replyModelPreview || canQueueSetup
                          ? 'default'
                          : 'secondary'
                      }
                      size="icon-sm"
                      disabled={
                        sendBlocked ||
                        !!setupSend ||
                        !prompt.trim() ||
                        isAttachmentPipelineBusy
                      }
                      data-test-id="send-message-button"
                      data-needs-model="true"
                      data-reply-model={replyModelPreview?.option.key}
                      aria-label={needsModelSendLabel}
                      onClick={() => handleSendMessage(prompt)}
                      className={sendActionClass}
                    >
                      <SendIcon
                        className={cn(
                          (replyModelPreview || canQueueSetup) &&
                            'text-primary-fg'
                        )}
                      />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {needsModelSendLabel}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  variant="default"
                  size="icon-sm"
                  disabled={
                    !prompt.trim() ||
                    sendBlocked ||
                    !!setupSend ||
                    isAttachmentPipelineBusy ||
                    blockSendUntilModelReady
                  }
                  data-test-id="send-message-button"
                  aria-label={t(
                    canSteer ? 'chat:pi.steer' : 'chat:sendMessage'
                  )}
                  onClick={() => handleSendMessage(prompt)}
                  className={sendActionClass}
                >
                  <SendIcon className="text-primary-fg" />
                </Button>
              ))}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )

  return (
    // ATO-462: the download panel docks above this element when the composer is
    // sitting at the bottom of the screen, so a running download never covers
    // the send button. Writing to a model that is still downloading is the
    // whole point of ATO-460, so the composer has to stay reachable.
    <div
      ref={composerAnchorRef}
      data-composer-anchor
      data-composer-variant={standardLayout ? 'standard' : 'compact'}
      className={cn('relative mx-auto w-full max-w-3xl', containerClassName)}
    >
      {quotedReply && (
        <div className="composer-quote" data-composer-quote>
          <span aria-hidden="true" className="composer-quote-mark">
            “
          </span>
          <p>{quotedReply.text}</p>
          <button
            type="button"
            onClick={onClearQuote}
            aria-label={t('chat:quote.remove')}
            title={t('chat:quote.remove')}
          >
            <IconX size={14} />
          </button>
        </div>
      )}
      <div className="relative">
        <div
          className={cn(
            'relative p-0.5 rounded-3xl',
            (startView || mode === 'agent') && '@container/plan',
            // Always visible: the skills slash menu pops above the composer
            // in both modes and would be clipped by overflow-hidden.
            'overflow-visible'
          )}
        >
          <div className="group/approval relative z-20">
            {/* Share the input's inset width, outside its streaming opacity
                and disabled toolbar. Absolute docking preserves scroll position. */}
            {approvalSlot}
            <div
              className={cn(
                standardLayout
                  ? 'home-field relative'
                  : 'relative z-20 px-0 pb-10 border rounded-3xl border-input bg-white dark:bg-input/30 group-has-[[data-slot=composer-approval]]/approval:rounded-t-none',
                !standardLayout && (startView || mode === 'agent') && '@max-[30rem]/plan:pb-20',
                !standardLayout && isStreaming && 'opacity-70',
                !standardLayout && isFocused && 'ring-1 ring-ring/50',
                isDragOver && 'ring-2 ring-ring/50 border-primary'
              )}
              data-start-field={startView}
              data-multiline={multiline || (standardLayout && !!startView) || undefined}
              data-dragging={(standardLayout && isDragOver) || undefined}
              data-drop-zone={attachmentsEnabled ? 'true' : undefined}
              onDragEnter={attachmentsEnabled ? handleDragEnter : undefined}
              onDragLeave={attachmentsEnabled ? handleDragLeave : undefined}
              onDragOver={attachmentsEnabled ? handleDragOver : undefined}
              onDrop={attachmentsEnabled ? handleDrop : undefined}
            >
              {attachments.length > 0 && (
                <div className="flex flex-col gap-2 p-2 pb-0">
                  <div className="flex flex-wrap gap-2 items-center">
                    {attachments
                      .map((att, idx) => ({ att, idx }))
                      .map(({ att, idx }) => {
                        const isImage = att.type === 'image'
                        const ext = att.fileType || att.mimeType?.split('/')[1]
                        const showAttachmentLoader =
                          (att.processing ||
                            (att.type === 'document' &&
                              !att.processed &&
                              isAttachmentPipelineBusy)) &&
                          !att.error

                        if (!isImage) {
                          return (
                            <AttachmentChip
                              key={`${att.type}-${idx}-${att.name}`}
                              compact={att.type === 'document'}
                              name={att.name}
                              fileType={att.fileType}
                              mimeType={att.mimeType}
                              size={att.size}
                              error={att.error}
                              isProcessing={showAttachmentLoader}
                              note={
                                att.type === 'video'
                                  ? t('chat:attachmentPreview.videoModelNote')
                                  : undefined
                              }
                              onOpen={() =>
                                setPreviewSource({
                                  name: att.name,
                                  path: att.path,
                                  url: att.dataUrl,
                                  mimeType: att.mimeType,
                                  fileType: att.fileType,
                                  size: att.size,
                                  inlineContent: att.inlineContent,
                                })
                              }
                              onRemove={() => handleRemoveAttachment(idx)}
                              onRetry={() => handleRetryAttachment(idx)}
                            />
                          )
                        }

                        return (
                          <div
                            key={`${att.type}-${idx}-${att.name}`}
                            className="group/attachment relative"
                          >
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  disabled={!att.dataUrl}
                                  aria-label={t(
                                    'chat:attachmentPreview.openPreview',
                                    { name: att.name }
                                  )}
                                  onClick={() =>
                                    setPreviewSource({
                                      name: att.name,
                                      url: att.dataUrl,
                                      mimeType: att.mimeType,
                                      size: att.size,
                                    })
                                  }
                                  className={cn(
                                    'relative border rounded-xl size-14 overflow-hidden',
                                    'flex items-center justify-center',
                                    att.dataUrl &&
                                      'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    showAttachmentLoader &&
                                      'ring-1 ring-primary/30 bg-muted/40'
                                  )}
                                >
                                  {att.dataUrl ? (
                                    <img
                                      className="object-cover w-full h-full"
                                      src={att.dataUrl}
                                      alt={`${att.name}`}
                                    />
                                  ) : (
                                    <div className="flex flex-col items-center justify-center text-muted-foreground">
                                      <IconPaperclip size={18} />
                                      {ext && (
                                        <span className="text-[10px] leading-none mt-0.5 uppercase opacity-70">
                                          .{ext}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {showAttachmentLoader && (
                                    <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
                                      <IconLoader2
                                        size={18}
                                        className="animate-spin text-primary"
                                      />
                                    </div>
                                  )}
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>
                                <div className="text-xs">
                                  <div
                                    className="font-medium truncate max-w-52"
                                    title={att.name}
                                  >
                                    {att.name}
                                  </div>
                                  <div className="opacity-70">
                                    {att.mimeType || 'image'}
                                    {att.size
                                      ? ` · ${formatBytes(att.size)}`
                                      : ''}
                                  </div>
                                  {showAttachmentLoader && (
                                    <div className="opacity-70 mt-1">
                                      Preparing attachment...
                                    </div>
                                  )}
                                </div>
                              </TooltipContent>
                            </Tooltip>

                            {!showAttachmentLoader && (
                              <button
                                type="button"
                                aria-label={`Remove ${att.name}`}
                                className="absolute -right-1.5 -top-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full bg-foreground text-background opacity-0 shadow-sm transition-opacity group-hover/attachment:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => handleRemoveAttachment(idx)}
                              >
                                <IconX size={13} />
                              </button>
                            )}
                          </div>
                        )
                      })}
                  </div>
                  {embeddingModelStatusText && (
                    <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      <IconLoader2
                        size={14}
                        className="animate-spin shrink-0"
                      />
                      {/* Wraps rather than truncates: at large type the
                          sentence would lose its end (design review D4). */}
                      <span className="min-w-0 text-pretty">
                        {embeddingModelStatusText}
                      </span>
                    </div>
                  )}
                </div>
              )}
              {incompatibleFiles && (
                <p role="alert" className="px-3 pb-2 text-sm text-destructive">
                  {t('chat:pi.unsupportedDraftFiles')}
                </p>
              )}
              {mode !== 'agent' && (
                <ToolCostHint
                  threadId={currentThreadId}
                  initialMessage={initialMessage}
                />
              )}
              <ConnectorMentionMenu picker={connectorPicker} />
              {manager && (
                <ToolsHub
                  initial={manager}
                  scope={mode === 'agent' ? modeKey : undefined}
                  planning={planning}
                  environment={projectEnvironment}
                  onClose={closeManager}
                  onUse={(skill) => {
                    if (mode === 'agent')
                      useToolAvailable
                        .getState()
                        .setSkillMuted(modeKey, skill.name, false)
                    handleAgentSkillSelect(skill)
                    closeManager()
                  }}
                />
              )}
              {selectedAgentSkill && (
                <div className="flex min-w-0 items-center gap-2 px-3 pt-2 text-sm">
                  <button
                    type="button"
                    className="flex min-w-0 items-center gap-2 rounded-full bg-muted px-3 py-1"
                    aria-label={t('common:taskTools.removeSkill', {
                      name: selectedAgentSkill.name,
                    })}
                    onClick={removeSkill}
                  >
                    <span className="truncate">
                      {skillTitle(selectedAgentSkill.name)}
                    </span>
                    <IconX className="shrink-0" size={14} />
                  </button>
                  {selectedAgentSkill.name === 'audio-transcribe' &&
                    attachmentsEnabled &&
                    (mode === 'agent'
                      ? !/\.(mp3|m4a|wav|ogg|flac|webm)"/i.test(prompt)
                      : hasAudio &&
                        !attachments.some((a) => a.type === 'audio')) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void attachSkillAudio()}
                      >
                        {t('common:taskTools.audio')}
                      </Button>
                    )}
                </div>
              )}
              <AgentSkillSlashMenu
                listId={agentSkillListId}
                recent={agentSkillSlashQuery?.query ? [] : recent}
                onBrowse={() => browseSkills()}
                onDismiss={() => {
                  dismissSkills()
                  textareaRef.current?.focus()
                }}
                skills={eligibleAgentSkills}
                activeIndex={agentSkillActiveIndex}
                loading={agentSkillsLoading}
                open={!showConnectors && agentSkillMenuOpen}
                onSelect={handleAgentSkillSelect}
                onActiveIndexChange={setAgentSkillActiveIndex}
              />
              <div
                className={
                  standardLayout ? 'home-prompt' : 'relative min-w-0 w-full px-4 pt-3'
                }
              >
                <TextareaAutosize
                  dir="auto"
                  ref={textareaRef}
                  minRows={reviewingPlan ? 1 : minRows}
                  rows={1}
                  maxRows={standardLayout ? undefined : maxRows}
                  value={prompt}
                  data-testid={'chat-input'}
                  data-connector-mentions={connectorPicker.mentions.length > 0 || undefined}
                  aria-autocomplete={showConnectors || agentSkillMenuOpen ? 'list' : undefined}
                  aria-controls={showConnectors ? connectorPicker.listId : agentSkillMenuOpen ? agentSkillListId : undefined}
                  aria-activedescendant={showConnectors
                    ? `${connectorPicker.listId}-${connectorPicker.activeIndex}`
                    : agentSkillMenuOpen && eligibleAgentSkills[agentSkillActiveIndex] ? `${agentSkillListId}-${agentSkillActiveIndex}` : undefined}
                  onBlur={connectorPicker.dismiss}
                  onSelect={({ currentTarget: input }) => {
                    if (input.selectionStart !== input.selectionEnd) connectorPicker.dismiss()
                  }}
                  onKeyUp={({ key, currentTarget: input }) => {
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
                      updateAgentSkillSlashQuery(input.value, input.selectionStart)
                      connectorPicker.updateQuery(
                        input.value,
                        input.selectionStart,
                        input.selectionEnd
                      )
                    }
                  }}
                  onChange={(e) => {
                    const nextValue = e.target.value
                    setPrompt(nextValue)
                    if (
                      selectedAgentSkill &&
                      !containsAgentSkillInvocation(
                        nextValue,
                        selectedAgentSkill.name
                      )
                    ) {
                      setSelectedAgentSkill(null)
                    }
                    // The user typed while dictating. Re-baseline so the next
                    // phrase lands after their edit instead of overwriting it,
                    // and give up the ability to cleanly undo the session.
                    if (
                      isVoiceActive &&
                      nextValue !== lastDictatedValueRef.current
                    ) {
                      lastDictatedValueRef.current = nextValue
                      useVoiceInput
                        .getState()
                        .rebase(
                          captureDictationAnchor(
                            nextValue,
                            e.target.selectionStart
                          )
                        )
                    }
                    updateAgentSkillSlashQuery(
                      nextValue,
                      e.target.selectionStart
                    )
                    connectorPicker.updateQuery(
                      nextValue,
                      e.target.selectionStart,
                      e.target.selectionEnd
                    )
                    // Count the number of newlines to estimate rows
                    const newRows = (nextValue.match(/\n/g) || []).length + 1
                    setRows(Math.min(newRows, maxRows))
                  }}
                  onKeyDown={(e) => {
                    if (connectorPicker.handleKeyDown(e)) return
                    // e.keyCode 229 is for IME input with Safari
                    const isComposing =
                      e.nativeEvent.isComposing || e.keyCode === 229
                    if (
                      agentSkillMenuOpen &&
                      !isComposing &&
                      ((agentSkillsLoading && e.key === 'Enter') ||
                        (e.key === 'Tab' && !eligibleAgentSkills.length))
                    ) {
                      e.preventDefault()
                      if (!agentSkillsLoading) browseSkills()
                      return
                    }
                    if (
                      agentSkillMenuOpen &&
                      eligibleAgentSkills.length > 0 &&
                      !isComposing
                    ) {
                      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        const direction = e.key === 'ArrowDown' ? 1 : -1
                        setAgentSkillActiveIndex((current) =>
                          moveAgentSkillActiveIndex(
                            current,
                            direction,
                            eligibleAgentSkills.length
                          )
                        )
                        return
                      }
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        e.preventDefault()
                        handleAgentSkillSelect(
                          eligibleAgentSkills[agentSkillActiveIndex] ??
                            eligibleAgentSkills[0]
                        )
                        return
                      }
                    }
                    if (isVoiceActive && e.key === 'Escape') {
                      e.preventDefault()
                      void useVoiceInput.getState().cancel()
                      return
                    }
                    if (agentSkillMenuOpen && e.key === 'Escape') {
                      e.preventDefault()
                      dismissSkills()
                      return
                    }
                    if (e.key === 'Enter' && !e.shiftKey && !isComposing) {
                      e.preventDefault()
                      if (agentSkillMenuOpen) dismissSkills()
                      if (
                        (!isStreaming || canSteer) &&
                        prompt.trim() &&
                        !isAttachmentPipelineBusy &&
                        !blockSendUntilModelReady
                      ) {
                        handleSendMessage(prompt)
                      }
                      // When Shift+Enter is pressed, a new line is added (default behavior)
                    }
                  }}
                  onClick={({ currentTarget: input }) => {
                    updateAgentSkillSlashQuery(input.value, input.selectionStart)
                    connectorPicker.updateQuery(
                      input.value,
                      input.selectionStart,
                      input.selectionEnd
                    )
                  }}
                  onPaste={handlePaste}
                  data-mode-placeholder={modePlaceholder || undefined}
                  placeholder={
                    isVoiceActive && !prompt
                      ? // Nothing is captured until the voice model is up, so
                        // "Listening — start speaking" would lose those words.
                        voicePhase === 'starting'
                        ? t('common:voiceInput.startingPlaceholder')
                        : t('common:voiceInput.placeholder')
                      : t(
                          reviewingPlan
                            ? 'chat:pi.planChanges'
                            : startView && mode === 'agent'
                              ? 'chat:pi.taskPlaceholder'
                              : 'common:placeholder.chatInput'
                        )
                  }
                  autoFocus
                  spellCheck={spellCheckChatInput}
                  data-gramm={spellCheckChatInput}
                  data-gramm_editor={spellCheckChatInput}
                  data-gramm_grammarly={spellCheckChatInput}
                  className={cn(
                    'block min-w-0 w-full resize-none border-none bg-transparent p-0 text-sm leading-[1.4] outline-0 break-words',
                    // Sideways is never a scroll axis here: text wraps, and
                    // WebKit otherwise rubber-bands a vertically scrollable
                    // textarea on a horizontal trackpad swipe.
                    'overflow-x-hidden overscroll-x-none',
                    rows < maxRows && 'scrollbar-hide',
                    className
                  )}
                />
                {modePlaceholder && (
                  <span className="home-placeholder" aria-hidden="true">
                    <span data-inactive={mode === 'agent' || undefined}>
                      {t('common:placeholder.chatInput')}
                    </span>
                    <span data-inactive={mode !== 'agent' || undefined}>
                      {t('chat:pi.taskPlaceholder')}
                    </span>
                  </span>
                )}
                {connectorPicker.mentions.length > 0 && (
                  <ConnectorMentionMirror
                    textareaRef={textareaRef}
                    value={prompt}
                    mentions={connectorPicker.mentions}
                  />
                )}
              </div>
              {!standardLayout && (
                <VoiceRecordingBar key={composerThreadKey} threadKey={composerThreadKey} />
              )}
              {(standardLayout || startView) && (
                <div className="home-actions">
                  <div className="mr-auto flex min-w-0 items-center gap-1 pr-0.5">
                    {attachButton}
                    {startView && (
                      <TaskStartActions
                        active={mode === 'agent'}
                        projectId={projectId}
                        editor={textareaRef}
                        draftKey={composerThreadKey}
                        disabled={startLocked}
                      />
                    )}
                  </div>
                  {startView && (
                    <StartModeControl
                      mode={mode}
                      projectId={projectId}
                      view={startView}
                      editor={textareaRef}
                      disabled={startLocked}
                    />
                  )}
                  {sendActions}
                </div>
              )}
            </div>
          </div>

          {/* inset-x, not w-full: the parent pads 2px, and a full-width box
              placed at the static position overhangs the right edge by that
              much — enough for the page's scroll container to let the whole
              composer be dragged sideways. */}
          <div
            data-testid="composer-toolbar"
            className={cn(
              // The right 8 px are split with the cluster below, which keeps
              // the last control's click target inside its own box.
              standardLayout
                ? 'home-controls relative mt-2'
                : 'absolute z-20 bg-transparent bottom-0 inset-x-0.5 py-2 pl-2 pr-1',
              !standardLayout && isStreaming && 'opacity-70'
            )}
          >
            {/* The row's bottom pad lifts every control by the same 2 px; a
                per-control `mb-1` used to lift only some of them, so the
                globe and the tools button sat lower than the paperclip. */}
            <div
              className={cn(
                'flex justify-between items-center w-full',
                !standardLayout && 'pb-1',
                (startView || mode === 'agent') &&
                  '@max-[30rem]/plan:flex-col @max-[30rem]/plan:items-stretch @max-[30rem]/plan:gap-1'
              )}
            >
              <div
                ref={toolbarStartRef}
                className={cn(
                  'flex min-w-0 items-center gap-1',
                  standardLayout ? 'relative max-w-full flex-auto shrink-0' : 'flex-1 px-1',
                  standardLayout && isVoiceActive && 'min-h-7 min-w-[min(100%,220px)]'
                )}
              >
                {/* Sized to its controls, not the row: its width is what
                    the model pill measures its room against. */}
                <div
                  ref={toolbarStartContentRef}
                  inert={standardLayout && (isStreaming || isVoiceActive)}
                  className={cn(
                    'flex items-center w-max',
                    standardLayout && isVoiceActive && 'invisible',
                    standardLayout
                      ? 'max-w-full flex-wrap gap-1 pe-1'
                      : 'px-1 gap-2',
                    mode === 'agent' && '@max-[30rem]/plan:max-w-full',
                    isStreaming &&
                      (standardLayout
                        ? 'opacity-75 pointer-events-none'
                        : 'opacity-50 pointer-events-none')
                  )}
                >
                  {!standardLayout && !startView && attachButton}
                  <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    multiple
                    accept={
                      mode === 'agent'
                        ? 'image/*'
                        : ATTACHABLE_EXTENSIONS.map((ext) => `.${ext}`).join(
                            ','
                          )
                    }
                    tabIndex={-1}
                    aria-hidden
                    onChange={handleBrowserFilePick}
                  />
                  <AgentApprovalModeSelect
                    compact={compactComposer}
                    standardLayout={standardLayout}
                    mode={approvalMode}
                    onChange={handleApprovalModeChange}
                    menuTitle={t('chat:agentApprovals.menuTitle')}
                    manualSelectedLabel={t(
                      'chat:agentApprovals.manualSelected'
                    )}
                    manualLabel={t('chat:agentApprovals.manual')}
                    manualDescription={t(
                      'chat:agentApprovals.manualDescription'
                    )}
                    skipSelectedLabel={t('chat:agentApprovals.skipSelected')}
                    skipLabel={t('chat:agentApprovals.skip')}
                    skipDescription={t('chat:agentApprovals.skipDescription')}
                    skipConfirmTitle={t('chat:agentApprovals.skipConfirmTitle')}
                    skipConfirmBody={t('chat:agentApprovals.skipConfirmBody')}
                    skipConfirmCancel={t(
                      'chat:agentApprovals.skipConfirmCancel'
                    )}
                    skipConfirmAccept={t(
                      'chat:agentApprovals.skipConfirmAccept'
                    )}
                  />
                  {/* //! Browse (Chrome) button — temporarily hidden
                {mode !== 'agent' && hasJanBrowserMCPConfig && modelSupportsBrowser && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={isJanBrowserMCPLoading}
                        className={cn(janBrowserMCPActive && "text-primary")}
                        onClick={
                          isJanBrowserMCPLoading
                            ? undefined
                            : handleBrowseClick
                        }
                      >
                        {isJanBrowserMCPLoading ? (
                          <IconLoader2
                            size={18}
                            className="text-primary animate-spin"
                          />
                        ) : (
                          <IconBrandChrome
                            size={18}
                            className={cn(
                              'text-muted-foreground',
                              janBrowserMCPActive && 'text-primary'
                            )}
                          />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>
                        {isJanBrowserMCPLoading
                          ? 'Starting...'
                          : janBrowserMCPActive
                            ? 'Browse (Active)'
                            : 'Browse'}
                      </p>
                    </TooltipContent>
                  </Tooltip>
                )}
                */}

                  {selectedModel?.capabilities?.includes('embeddings') && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className={COMPOSER_ICON_ACTION}
                          aria-label={t('embeddings')}
                        >
                          <IconCodeCircle2
                            size={18}
                            className="text-muted-foreground"
                          />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{t('embeddings')}</p>
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {/* Servers and their tools live behind this one menu, which
                      is also where a server gets (dis)connected. Like the
                      web-search globe beside it, the button is a fixture of
                      the toolbar: no setting hides it, and it stays put even
                      with every MCP server switched off — the dropdown says
                      so itself, and an icon that vanishes when web search
                      goes off reads as a bug. */}
                  {showToolControls &&
                    (mode !== 'agent' &&
                    MCPToolComponent &&
                    hasActiveMCPServers ? (
                      // Use custom MCP component
                      <McpExtensionToolLoader
                        tools={connectorTools}
                        hasActiveMCPServers={hasActiveMCPServers}
                        selectedModelHasTools={supportsTools}
                        initialMessage={initialMessage}
                        MCPToolComponent={MCPToolComponent}
                      />
                    ) : (
                      // The tools button is the menu's own trigger, so Enter,
                      // Space and the arrow keys open it and closing hands
                      // focus back to it. It used to wrap a trigger <div> of
                      // its own: a click reached the menu but a key did not,
                      // and focus came back to an element that cannot hold it.
                      <Tooltip
                        open={tooltipToolsAvailable && !dropdownToolsAvailable}
                        onOpenChange={setTooltipToolsAvailable}
                      >
                        <DropdownPlugins
                          agent={mode === 'agent'}
                          packageScope={modeKey}
                          initialMessage={isDraftComposer}
                          projectId={projectId}
                          skills={IS_TAURI ? agentSkills : undefined}
                          appSkills={installedSkills}
                          skillsLoading={agentSkillsLoading}
                          onManage={IS_TAURI ? setManager : undefined}
                          onUse={handleAgentSkillSelect}
                          onToggleSkill={handleAgentSkillToggle}
                          onOpenChange={(isOpen) => {
                            setDropdownToolsAvailable(isOpen)
                            if (isOpen) {
                              setTooltipToolsAvailable(false)
                            }
                          }}
                        >
                          {(_isOpen, count, summary) => {
                            const ConnectorIcon = standardLayout
                              ? RoundedPuzzle
                              : PuzzleIcon
                            return (
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className={cn(
                                    COMPOSER_ICON_ACTION,
                                    standardLayout && 'composer-connectors',
                                    'h-7 gap-1 px-1.5 py-0'
                                  )}
                                  aria-label={toolsLabel}
                                  aria-description={summary ?? String(count)}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <ConnectorIcon
                                    {...(!standardLayout && { size: 18 })}
                                    className={cn(
                                      'text-muted-foreground',
                                      count > 0 && 'text-primary'
                                    )}
                                  />
                                  {showToolLabels && (
                                    <span className="text-muted-foreground font-normal">
                                      {toolsLabel}
                                    </span>
                                  )}
                                  <span
                                    className="relative text-xs tabular-nums text-muted-foreground"
                                    data-testid="tools-count"
                                  >
                                    {startView ? (
                                      <>
                                        <span
                                          className="previous-tool-count absolute inset-0 opacity-0"
                                          aria-hidden="true"
                                        />
                                        <span className="current-tool-count block">{count}</span>
                                      </>
                                    ) : count}
                                  </span>
                                  <TooltipContent>{summary ?? toolsLabel}</TooltipContent>
                                </Button>
                              </TooltipTrigger>
                            )
                          }}
                        </DropdownPlugins>
                      </Tooltip>
                    ))}

                  {/* The Add menu renders its active options into the toolbar. */}
                  {standardLayout ? (
                    <div
                      className="flex min-w-0 items-center gap-2 empty:hidden"
                      data-mode-chips={startView || undefined}
                      ref={setChipSlot}
                    />
                  ) : showToolControls && (
                    <WebSearchToggle
                      initialMessage={isDraftComposer}
                      projectId={projectId}
                      className={COMPOSER_ICON_ACTION}
                    />
                  )}
                  {/* Reserve the translated Plan control's width so toggling it
                      also keeps the model picker and Send in place. */}
                  {!standardLayout && (mode === 'agent' || startView) && (
                    <div
                      className={cn(
                        'flex shrink-0 items-center border-s border-border ps-1',
                        (!planning || mode !== 'agent') && 'invisible'
                      )}
                    >
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-sm whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                            aria-label={t('chat:pi.exitPlanMode')}
                            disabled={!planning || planModeLocked || isStreaming}
                            onClick={() =>
                              setPlanMode(modeKey, false)
                            }
                          >
                            <IconBulb className="size-4" aria-hidden />
                            <span>{t('chat:pi.planMode')}</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {t('chat:pi.exitPlanMode')}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                </div>
                {standardLayout && (
                  <VoiceRecordingBar key={composerThreadKey} threadKey={composerThreadKey} />
                )}
              </div>

              <div
                className={cn(
                  'flex items-center justify-end',
                  standardLayout ? 'ml-auto max-w-full gap-1' : 'pr-1'
                )}
              >
                {showContext && (
                  <ContextSizeControl
                    messages={threadMessages || []}
                    uploadedFiles={uploadedImages}
                  />
                )}
                {agentContextControl}
                {/* The model rides with the microphone rather than the
                    attachment cluster: both change how the next message is
                    produced. The pill names the model and, while thinking is
                    on, how hard it thinks. */}
                <div
                  ref={modelPillSlotRef}
                  className={standardLayout ? 'flex min-w-0' : 'flex shrink-0'}
                >
                  <DropdownModelProvider
                    onChooseAgentModel={mode === 'agent' ? () => setAgentPickerOpen(true) : undefined}
                    standardLayout={standardLayout}
                    className={standardLayout ? 'home-model' : 'mr-2'}
                    compact={compactModelPill}
                  />
                </div>

                <AssistantSettingsButton />
                {!standardLayout && !startView && sendActions}
              </div>
            </div>
          </div>
        </div>
      </div>

      {message && (
        <div className="-mt-0.5 mx-2 pb-2 px-3 pt-1.5 rounded-b-lg text-xs text-destructive transition-all duration-200 ease-in-out">
          <div className="flex items-center gap-1 justify-between">
            {message}
            <IconX
              className="size-3 text-muted-foreground cursor-pointer"
              onClick={() => {
                setMessage('')
                // Reset file input to allow re-uploading the same file
                if (fileInputRef.current) {
                  fileInputRef.current.value = ''
                }
              }}
            />
          </div>
        </div>
      )}

      {(setupSend || canQueueSetup) && (
        <div
          className="flex flex-wrap items-center justify-center gap-2 px-2 pt-2 text-xs text-muted-foreground"
          role="status"
        >
          {setupSend ? (
            <>
              {t('onboarding:engine.queued')}
              <button
                type="button"
                className="underline"
                onClick={() =>
                  useDeferredFirstSend.getState().clear(setupSend.id)
                }
              >
                {t('onboarding:engine.cancelSend')}
              </button>
            </>
          ) : (
            t('onboarding:engine.sendHint')
          )}
        </div>
      )}
      {agentPickerOpen && (
        <Suspense fallback={null}>
          <AgentModels
            onClose={() => setAgentPickerOpen(false)}
            onChat={startView ? () => {
              setAgentPickerOpen(false)
              void router.navigate(
                composerDestination('chat', textareaRef.current, startView, projectId)
              )
            } : undefined}
          />
        </Suspense>
      )}
      <ReplyModelGate
        open={replyGateOpen}
        onOpenChange={setReplyGateOpen}
        onResolved={handleReplyGateResolved}
        onDismissed={handleReplyGateDismissed}
      />

      {isLlamacppProvider(selectedProvider) &&
        isModelActive &&
        !tokenCounterCompact &&
        !initialMessage &&
        (threadMessages?.length > 0 || prompt.trim().length > 0) && (
          <div className="flex-1 w-full flex justify-start px-2">
            <TokenCounter
              messages={threadMessages || []}
              uploadedFiles={uploadedImages}
            />
          </div>
        )}

      <JanBrowserExtensionDialog
        open={extensionDialogOpen}
        onOpenChange={setExtensionDialogOpen}
        state={extensionDialogState}
        onCancel={handleExtensionDialogCancel}
      />

      {/* "This model can't see images": the vision models that run here. */}
      <VisionModelDialog
        open={showVisionModelPrompt}
        onOpenChange={setShowVisionModelPrompt}
        modelName={selectedModel ? getModelDisplayName(selectedModel) : ''}
        onModelReady={handleVisionModelDownloadComplete}
      />

      <AttachmentPreviewDialog
        source={previewSource}
        onClose={() => setPreviewSource(null)}
      />
    </div>
  )
})

export default ChatInput
