import type { ToolUIPart } from 'ai'
import type { LucideIcon } from '@/components/icons/lucide'
import { Bell, ChevronRight, ClipboardList, FileText, Folder, GitBranch, Globe, Loader2, SquareTerminal, Wrench } from '@/components/icons/lucide'
import { CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { ToolPresentation } from '@/lib/tools/types'
import { toolActivityLabel } from '@/lib/tools/activity-label'
import { cn } from '@/lib/utils'
import { Tool, ToolContent } from './tool'
import { WebSearchToolRenderer } from './renderers/web-search-tool-renderer'
import { WebFetchToolRenderer } from './renderers/web-fetch-tool-renderer'
import { GenericToolRenderer } from './renderers/generic-tool-renderer'
import { ChatExecToolRenderer } from './renderers/chat-exec-tool-renderer'

export function toolIcon(
  toolName: string,
  kind: ToolPresentation['kind']
): LucideIcon {
  if (kind === 'chat_exec') return SquareTerminal
  if (kind === 'pi_file' || toolName === 'read') return FileText
  if (kind !== 'generic') return Globe
  if (/^os\.(web|http)\./.test(toolName)) return Globe
  if (/^os\.(shell|proc)\./.test(toolName)) return SquareTerminal
  if (toolName.startsWith('os.git.')) return GitBranch
  if (/^os\.fs\.(list|glob|mkdir)$/.test(toolName)) return Folder
  if (toolName.startsWith('os.fs.')) return FileText
  if (toolName.startsWith('os.clipboard.')) return ClipboardList
  if (toolName === 'os.notify') return Bell
  return Wrench
}

/** One readable action; raw parameters and errors remain in the disclosure. */
export function ToolRenderer({
  toolName,
  presentation,
  state,
  onRetry,
}: {
  toolName: string
  presentation: ToolPresentation
  state: ToolUIPart['state']
  onRetry?: () => void
}) {
  const { t } = useTranslation('chat')
  const running = state === 'input-streaming' || state === 'input-available'
  const denied = (state as string) === 'output-denied'
  const loopSkipped =
    denied &&
    presentation.kind === 'generic' &&
    presentation.deniedReason === 'tool-loop'
  const failed =
    state === 'output-error' ||
    (denied && !loopSkipped) ||
    (presentation.kind === 'chat_exec' && presentation.failed)
  const Icon = running ? Loader2 : toolIcon(toolName, presentation.kind)
  const label = toolActivityLabel(toolName, presentation, state, t)

  return (
    <Tool state={state} className="group/tool">
      <CollapsibleTrigger
        title={label}
        aria-label={label}
        className="flex min-h-6 w-full min-w-0 items-center gap-2 rounded-sm py-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon
          aria-hidden="true"
          className={cn(
            'size-[18px] shrink-0',
            running && 'animate-spin',
            failed && 'text-destructive'
          )}
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="ml-auto flex shrink-0 items-center pl-2">
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 shrink-0 opacity-0 transition group-hover/tool:opacity-100 group-data-[state=open]/tool:rotate-90 group-data-[state=open]/tool:opacity-100"
          />
        </span>
      </CollapsibleTrigger>

      <ToolContent>
        {presentation.kind === 'web_search_exa' && (
          <WebSearchToolRenderer
            presentation={presentation}
            onRetry={onRetry}
          />
        )}

        {presentation.kind === 'web_fetch_exa' && (
          <WebFetchToolRenderer presentation={presentation} />
        )}

        {presentation.kind === 'generic' && (
          <GenericToolRenderer presentation={presentation} />
        )}

        {presentation.kind === 'pi_file' && (
          <div className="min-w-0 max-h-72 overflow-auto rounded border text-xs">
            {presentation.lines.map((line, i) => (
              <pre
                key={i}
                className={
                  line.kind === 'add'
                    ? 'whitespace-pre-wrap break-all bg-green-500/10 px-2'
                    : 'whitespace-pre-wrap break-all bg-red-500/10 px-2'
                }
              >
                {line.kind === 'add' ? '+ ' : '− '}
                {line.text}
              </pre>
            ))}
            {presentation.errorText && (
              <p className="break-words p-2 text-destructive">
                {presentation.errorText}
              </p>
            )}
          </div>
        )}
        {presentation.kind === 'chat_exec' && (
          <ChatExecToolRenderer presentation={presentation} />
        )}
      </ToolContent>
    </Tool>
  )
}
