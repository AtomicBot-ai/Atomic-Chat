import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowRight, Bot } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { localStorageKey } from '@/constants/localStorage'
import { useAgentMode } from '@/hooks/useAgentMode'
import { projectBrowserKey, taskDraftKey } from '@/lib/pi/navigation'
import { cloneBusy, emptyView, usePiStore } from '@/stores/pi-agent-store'
import type { AgentWorkspaceRoot } from '@/types/agent'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { useThreads } from '@/hooks/useThreads'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { AgentIcon } from './AgentIcon'
import './server/ServerPage.css'

const agents = {
  codex: { id: 'codex', name: 'Codex' },
  claude: { id: 'claude-code', name: 'Claude Code' },
  pi: { id: 'pi', name: 'Pi' },
  copilot: { id: 'copilot', name: 'GitHub Copilot CLI' },
}
type Source = keyof typeof agents
type Workspace = { key: string; name: string; path: string }
type Preview = {
  id: string
  imported: boolean
  title: string
  updated: number
  workspace?: Workspace | null
}
type Destination = NonNullable<NonNullable<Thread['metadata']>['project']>
type Listing = { chats: Preview[]; failed: number }
type Report = {
  threads: Thread[]
  organized: string[]
  linked: Record<string, AgentWorkspaceRoot>
  unavailable: number
  skipped: number
  failed: number
}

async function prepareProjects(chats: Preview[]) {
  const workspaces = chats.flatMap(({ workspace }) =>
    workspace ? [workspace] : []
  )
  if (!workspaces.length) return undefined
  const folders = await getServiceHub()
    .projects()
    .ensureImportedProjects(workspaces)
  useThreadManagementStore.getState().setFolders(folders)
  const byKey = new Map(
    folders.map((folder) => [folder.importedWorkspace, folder])
  )
  const projects: Record<string, Destination> = {}
  for (const chat of chats) {
    if (!chat.workspace) continue
    const folder = byKey.get(chat.workspace.key)
    if (!folder) throw new Error('Missing import destination')
    const { id, name, updated_at } = folder
    projects[chat.id] = { id, name, updated_at }
  }
  return projects
}

export default function AgentHistoryCard() {
  const { t } = useTranslation()
  const [source, setSource] = useState<Source>()
  const descriptionId = useId()
  return (
    <section>
      <h3 data-card-title>{t('settings:agentHistory.title')}</h3>
      <div className="sp-tools-grid">
        {(Object.keys(agents) as Source[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-haspopup="dialog"
            aria-label={t('settings:agentHistory.chooseFrom', {
              agent: agents[id].name,
            })}
            aria-describedby={`${descriptionId}-${id}`}
            className="sp-tool group cursor-pointer bg-(--settings-group) text-left text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => setSource(id)}
          >
            <span className="sp-tool-heading">
              <span className="sp-agent-icon" aria-hidden="true">
                <AgentIcon agent={agents[id]} />
              </span>
              <span className="min-w-0 truncate text-[max(15px,var(--font-size-base))] font-semibold">
                {agents[id].name}
              </span>
            </span>
            <span
              id={`${descriptionId}-${id}`}
              className="mb-1 flex-1 text-[max(13px,var(--text-xs))] leading-normal text-muted-foreground"
            >
              {t(`settings:agentHistory.${id}`)}
            </span>
            <span className="sp-button min-h-9 border-0 bg-foreground/5 px-3.5 text-[max(13px,var(--text-xs))] font-medium group-hover:bg-foreground/10 group-focus-visible:bg-foreground/10">
              {t('settings:agentHistory.choose')}
              <ArrowRight size={14} aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-2 px-0.5 text-[max(13px,var(--text-xs))] text-muted-foreground">
        <Bot size={16} className="shrink-0" aria-hidden="true" />
        {t('settings:agentHistory.destination')}
      </p>
      {source && (
        <HistoryDialog source={source} close={() => setSource(undefined)} />
      )}
    </section>
  )
}

// Reserve this reply for a single prompt, even if another reminder is due.
export function AgentHistoryPrompt({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  const descriptionId = useId()
  const [state, setState] = useState<'pending' | 'open' | 'skip' | 'closed'>(
    'pending'
  )
  const [source, setSource] = useState<Source>()
  const claimed = useRef(false)

  useEffect(() => {
    if (state !== 'pending') return
    const reveal = () => {
      if (
        claimed.current ||
        document.hidden ||
        document.querySelector(
          'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'
        )
      )
        return
      try {
        const key = localStorageKey.agentHistoryPromptShown
        if (localStorage.getItem(key)) return setState('skip')
        const imported = Object.values(useThreads.getState().threads).some(
          (thread) => thread.metadata?.importedFrom
        )
        localStorage.setItem(key, '1')
        claimed.current = true
        setState(imported ? 'skip' : 'open')
      } catch {
        setState('skip')
      }
    }
    const observer = new MutationObserver(reveal)
    observer.observe(document.body, { childList: true })
    document.addEventListener('visibilitychange', reveal)
    reveal()
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', reveal)
    }
  }, [state])

  if (state === 'skip') return children
  if (state !== 'open') return null
  const close = () => setState('closed')
  if (source)
    return (
      <HistoryDialog
        source={source}
        close={close}
        back={() => setSource(undefined)}
      />
    )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        aria-describedby={descriptionId}
        className="gap-5 rounded-2xl"
      >
        <DialogHeader className="min-w-0 pe-5 text-start">
          <DialogTitle className="leading-tight">
            {t('settings:agentHistory.promptTitle')}
          </DialogTitle>
          <DialogDescription>
            <span id={descriptionId}>
              {t('settings:agentHistory.promptDescription')}
            </span>
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-2">
          {(Object.keys(agents) as Source[]).map((id) => (
            <Button
              key={id}
              variant="secondary"
              className="h-auto min-w-0 justify-start gap-3 rounded-xl px-3 text-sm"
              aria-haspopup="dialog"
              aria-label={t('settings:agentHistory.chooseFrom', {
                agent: agents[id].name,
              })}
              onClick={() => setSource(id)}
            >
              <span aria-hidden="true" className="[&_svg]:size-6">
                <AgentIcon agent={agents[id]} />
              </span>
              <span className="min-w-0 flex-1 truncate text-start">
                {agents[id].name}
              </span>
              <ArrowRight
                aria-hidden="true"
                className="text-muted-foreground"
              />
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t('onboarding-permissions:notNow')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function HistoryDialog({
  source,
  close,
  back,
}: {
  source: Source
  close: () => void
  back?: () => void
}) {
  const { t, i18n } = useTranslation()
  const descriptionId = useId()
  const [listing, setListing] = useState<Listing>()
  const [error, setError] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [includeProjects, setIncludeProjects] = useState(true)
  const [useFolders, setUseFolders] = useState(true)
  const [review, setReview] = useState(false)
  const supportsFolders = source === 'codex' || source === 'claude'
  const linkFolders = supportsFolders && includeProjects && useFolders
  const folders = useThreadManagementStore((state) => state.folders)
  const threadsById = useThreads((state) => state.threads)
  const activity = usePiStore((state) =>
    linkFolders ? state.threads : undefined
  )
  const agent = agents[source].name

  useEffect(() => {
    let active = true
    invoke<Listing>('list_agent_chats', { source }).then(
      (result) => {
        if (active) setListing(result)
      },
      () => {
        if (active) setError(true)
      }
    )
    return () => {
      active = false
    }
  }, [source])

  const search = query.trim().toLocaleLowerCase()
  const hasProjects = listing?.chats.some((chat) => chat.workspace)
  const importedFolders = new Map(
    folders.map((folder) => [folder.id, folder.importedWorkspace])
  )
  const canLink = (chat: Preview) => {
    if (!linkFolders || !chat.workspace) return false
    if (!chat.imported) return true
    const metadata = threadsById[chat.id]?.metadata
    const project = metadata?.project
    return (
      metadata?.agent?.cwd === '' &&
      !metadata.scheduledTaskId &&
      !cloneBusy(activity?.[chat.id] ?? emptyView) &&
      (!project || importedFolders.get(project.id) === chat.workspace.key)
    )
  }
  const canSelect = (chat: Preview) => {
    if (!chat.imported) return true
    const metadata = threadsById[chat.id]?.metadata
    return Boolean(
      includeProjects &&
        chat.workspace &&
        metadata?.kind === 'agent' &&
        metadata.importedFrom === source &&
        (!metadata.project || canLink(chat))
    )
  }
  const visible =
    listing?.chats.filter(
      (chat) =>
        chat.title.toLocaleLowerCase().includes(search) ||
        chat.workspace?.path.toLocaleLowerCase().includes(search)
    ) ?? []
  const groups = new Map<string, Preview[]>()
  for (const chat of visible) {
    const key = chat.workspace?.key ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(chat)
  }
  const available = visible.filter(canSelect)
  const chosen =
    listing?.chats.filter((chat) => selected.has(chat.id) && canSelect(chat)) ??
    []
  const all =
    available.length > 0 && available.every(({ id }) => selected.has(id))
  const toggle = (chats: Preview[], checked: boolean) => {
    const next = new Set(selected)
    for (const { id } of chats) {
      if (checked) next.add(id)
      else next.delete(id)
    }
    setSelected(next)
  }

  const paths = new Map<string, string>()
  for (const chat of chosen) {
    if (chat.workspace && canLink(chat)) paths.set(chat.id, chat.workspace.path)
  }
  const submit = async () => {
    setBusy(true)
    try {
      const projects = includeProjects
        ? await prepareProjects(chosen)
        : undefined
      const destinations =
        projects &&
        Object.fromEntries(
          Object.entries(projects).map(([id, project]) => [
            id,
            paths.has(id)
              ? { ...project, workspacePath: paths.get(id) }
              : project,
          ])
        )
      const {
        threads,
        failed,
        skipped,
        organized = [],
        linked = {},
        unavailable = 0,
      } = await invoke<Report>('import_agent_chats', {
        source,
        ids: chosen.map(({ id }) => id),
        ...(destinations && { projects: destinations }),
      })
      if (threads.length || organized.length) {
        useThreads
          .getState()
          .addPersistedThreads(
            threads,
            Object.fromEntries(organized.map((id) => [id, projects?.[id]])),
            linked
          )
        const modes = useAgentMode.getState()
        for (const [id, root] of Object.entries(linked)) {
          const project = projects?.[id]
          if (!project) continue
          const draft = taskDraftKey(project.id)
          const browser = projectBrowserKey(project.id)
          if (!modes.getWorkspace(draft).primaryRoot)
            modes.setPrimaryRoot(draft, { ...root, canEdit: true })
          if (!modes.getWorkspace(browser).primaryRoot)
            modes.setPrimaryRoot(browser, { ...root, canEdit: false })
        }
      }
      const message = t(
        paths.size
          ? 'settings:agentHistory.folderResult'
          : organized.length
            ? 'settings:agentHistory.organizedResult'
            : 'settings:agentHistory.result',
        {
          organized: organized.length,
          linked: Object.keys(linked).length,
          unavailable,
          added: threads.length,
          failed,
          skipped,
        }
      )
      if (failed || unavailable) toast.warning(message)
      else toast.success(message)
      close()
    } catch {
      toast.error(t('settings:agentHistory.error'))
      setBusy(false)
    }
  }

  if (review) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) setReview(false)
        }}
      >
        <DialogContent showCloseButton={!busy} aria-describedby={descriptionId}>
          <DialogHeader className="pr-5">
            <DialogTitle>
              {t('settings:agentHistory.confirmFolders')}
            </DialogTitle>
            <DialogDescription>
              <span id={descriptionId}>
                {t('settings:agentHistory.folderAccess')}
              </span>
            </DialogDescription>
          </DialogHeader>
          <ul className="min-w-0 max-h-[38vh] overflow-y-auto divide-y rounded-lg border">
            {Array.from(new Set(paths.values()), (path) => (
              <li
                key={path}
                dir="ltr"
                className="px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap"
              >
                {path}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setReview(false)}
            >
              {t('common:back')}
            </Button>
            <Button disabled={busy || !paths.size} onClick={submit}>
              {t(
                busy
                  ? 'settings:agentHistory.importing'
                  : 'settings:agentHistory.allowImport'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  const status = error
    ? t('settings:agentHistory.readError')
    : !listing
      ? t('settings:agentHistory.loading')
      : !listing.chats.length
        ? t('settings:agentHistory.empty', { agent })
        : !visible.length
          ? t('settings:agentHistory.noMatches')
          : undefined

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent
        aria-describedby={descriptionId}
        showCloseButton={!busy}
        className="flex flex-col sm:max-w-xl lg:max-w-xl xl:max-w-xl"
      >
        <DialogHeader className="pr-5">
          <DialogTitle>
            {t('settings:agentHistory.from', { agent })}
          </DialogTitle>
          <DialogDescription>
            <span id={descriptionId}>
              {t('settings:agentHistory.description')}
            </span>
          </DialogDescription>
        </DialogHeader>
        {hasProjects && (
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            {t('settings:agentHistory.projects')}
            <Switch
              checked={includeProjects}
              disabled={busy}
              onCheckedChange={setIncludeProjects}
            />
          </label>
        )}
        {hasProjects && includeProjects && supportsFolders && (
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            {t('settings:agentHistory.useFolders')}
            <Switch
              checked={useFolders}
              disabled={busy}
              onCheckedChange={setUseFolders}
            />
          </label>
        )}
        <Input
          type="search"
          aria-label={t('settings:agentHistory.search')}
          placeholder={t('settings:agentHistory.search')}
          value={query}
          disabled={busy || !listing?.chats.length}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div
          className="h-[38vh] min-h-24 overflow-y-auto rounded-lg border"
          aria-busy={!listing && !error}
        >
          {status && (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              {status}
            </p>
          )}
          {Array.from(groups, ([key, chats]) => {
            const workspace = chats[0].workspace
            const selectable = chats.filter(canSelect)
            const checked =
              selectable.length > 0 &&
              selectable.every((chat) => selected.has(chat.id))
            return (
              <div key={key}>
                {hasProjects && (
                  <label className="flex items-center gap-3 bg-muted px-3 py-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={checked}
                      disabled={busy || !selectable.length}
                      ref={(node) => {
                        if (node)
                          node.indeterminate =
                            !checked &&
                            selectable.some((chat) => selected.has(chat.id))
                      }}
                      onChange={(e) => toggle(selectable, e.target.checked)}
                    />
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={workspace?.path}
                    >
                      {workspace?.name ?? t('settings:agentHistory.noProject')}
                      {workspace && (
                        <span
                          className="block truncate text-xs font-normal text-muted-foreground"
                          dir="auto"
                        >
                          {workspace.path}
                        </span>
                      )}
                    </span>
                    <span className="text-xs tabular-nums">{chats.length}</span>
                  </label>
                )}
                {chats.map((chat) => {
                  const locked = !canSelect(chat)
                  return (
                    <label
                      key={chat.id}
                      className={`flex items-center gap-3 px-3 py-2 text-sm hover:bg-accent has-disabled:opacity-60 cursor-pointer ${hasProjects ? 'pl-7' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-primary"
                        checked={locked || selected.has(chat.id)}
                        disabled={locked || busy}
                        onChange={(e) => toggle([chat], e.target.checked)}
                      />
                      <span
                        className="min-w-0 flex-1 truncate"
                        title={chat.title}
                      >
                        {chat.title}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {chat.imported
                          ? t(
                              locked
                                ? 'settings:agentHistory.imported'
                                : canLink(chat)
                                  ? 'settings:agentHistory.linkFolder'
                                  : 'settings:agentHistory.organize'
                            )
                          : new Date(chat.updated).toLocaleDateString(
                              i18n.language
                            )}
                      </span>
                    </label>
                  )
                })}
              </div>
            )
          })}
        </div>
        {!!listing?.failed && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('settings:agentHistory.unreadable', { total: listing.failed })}
          </p>
        )}
        <DialogFooter className="flex-wrap">
          <Button
            className="mr-auto"
            variant="ghost"
            disabled={busy || !available.length}
            onClick={() => toggle(available, !all)}
          >
            {all
              ? t('settings:agentHistory.clear')
              : t('settings:agentHistory.all', { total: available.length })}
          </Button>
          <Button variant="outline" disabled={busy} onClick={back ?? close}>
            {t(back ? 'common:back' : 'settings:cancel')}
          </Button>
          <Button
            disabled={busy || !chosen.length}
            onClick={paths.size ? () => setReview(true) : submit}
          >
            {busy
              ? t('settings:agentHistory.importing')
              : t(
                  paths.size
                    ? 'settings:agentHistory.review'
                    : 'settings:agentHistory.import',
                  { total: chosen.length }
                )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
