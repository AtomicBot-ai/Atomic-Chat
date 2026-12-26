import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Code2,
  Download,
  Expand,
  ExternalLink,
  FileText,
  ImageIcon,
  X,
} from '@/components/icons/lucide'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useServiceHub } from '@/hooks/useServiceHub'
import { classifyAttachmentPreview } from '@/lib/attachment-preview'
import type { ChatResource, ChatResources } from '@/lib/chat-results'
import { downloadViaTauri } from '@/lib/codeBlockDownload'
import { isPlatformTauri } from '@/lib/platform/utils'
import { CopyButton } from './CopyButton'
import {
  AttachmentPreviewBody,
  AttachmentPreviewDialog,
} from './AttachmentPreviewDialog'

async function saveCode({ code, language, name }: ChatResource) {
  if (!code) return
  if (isPlatformTauri()) {
    return downloadViaTauri({
      code,
      language: language || 'text',
      fileName: name,
    })
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([code], { type: 'text/plain;charset=utf-8' })
  )
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

const icons = { code: Code2, image: ImageIcon, file: FileText }

export function ChatResultsPanel({
  resources,
  onClose,
  toolbarClose = false,
  selectedId,
  onSelect,
}: {
  toolbarClose?: boolean
  selectedId?: string
  onSelect?: (id: string) => void
  resources: ChatResources
  onClose: () => void
}) {
  const { t } = useTranslation('chat')
  const hub = useServiceHub()
  const fallback = resources.results.at(-1) ?? resources.inputs[0]
  const [localSelection, setLocalSelection] = useState(() => fallback?.id)
  const selection = selectedId ?? localSelection
  const [expandedId, setExpandedId] = useState<string>()
  const panel = useRef<HTMLElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (toolbarClose) panel.current?.focus({ preventScroll: true })
  }, [toolbarClose])
  const selected =
    resources.results.find((item) => item.id === selection) ??
    resources.inputs.find((item) => item.id === selection) ??
    fallback
  const name = selected && (selected.name || t(`results.${selected.kind}`))
  const preview = useMemo(
    () =>
      selected && !selected.name && name ? { ...selected, name } : selected,
    [selected, name]
  )
  if (!selected || !preview) return null
  const expanded = expandedId === selected.id
  const externalUrl = selected.externalUrl
  const section = (items: ChatResource[], title: string) =>
    items.length > 0 && (
      <section className="space-y-1" aria-label={title}>
        <h3 className="mb-2 px-2 text-xs font-medium text-muted-foreground wrap-anywhere">
          {title}
        </h3>
        {items.map((resource) => {
          const Icon = icons[resource.kind]
          const label = t(`results.${resource.kind}`)
          return (
            <button
              key={resource.id}
              type="button"
              onClick={() => {
                setLocalSelection(resource.id)
                onSelect?.(resource.id)
                if (scrollArea.current) scrollArea.current.scrollTop = 0
              }}
              aria-pressed={resource === selected}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-foreground/[.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground/[.045]"
              title={resource.name || label}
            >
              {resource.kind === 'image' && resource.url ? (
                <img
                  src={resource.url}
                  alt=""
                  className="size-9 shrink-0 rounded-lg bg-muted object-cover"
                  loading="lazy"
                />
              ) : (
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-foreground/[.035] text-muted-foreground">
                  <Icon className="size-4" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {resource.name || label}
                </span>
                {resource.name && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {label}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </section>
    )

  return (
    <aside
      ref={panel}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background outline-none"
      tabIndex={toolbarClose ? -1 : undefined}
      aria-label={t('results.title')}
      data-chat-results
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !expanded && !event.defaultPrevented) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <header className="flex h-[var(--page-header-height)] min-h-12 shrink-0 items-center justify-between gap-2 px-4">
        <h2 className="truncate text-sm font-medium">{t('results.title')}</h2>
        {!toolbarClose && (
          <Button
            autoFocus
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
            aria-label={t('results.close')}
            title={t('results.close')}
          >
            <X className="size-4" />
          </Button>
        )}
      </header>
      <div
        ref={scrollArea}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 pb-5"
      >
        <section
          className="overflow-hidden rounded-2xl bg-foreground/[.025]"
          aria-label={name}
        >
          <div className="flex min-h-11 items-center gap-2 px-3 py-1.5">
            <span
              className="min-w-0 flex-1 truncate text-xs font-medium"
              title={name}
            >
              {name}
            </span>
            {selected.kind === 'code' ? (
              <>
                <CopyButton
                  key={selected.id}
                  text={selected.code || ''}
                  ariaLabel={t('common:copy')}
                />
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() =>
                    void saveCode(selected).catch(() =>
                      toast.error(t('results.downloadFailed'))
                    )
                  }
                  aria-label={t('results.download')}
                  title={t('results.download')}
                >
                  <Download className="size-3.5" />
                </Button>
              </>
            ) : externalUrl ? (
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() =>
                  void hub
                    .opener()
                    .open(externalUrl)
                    .catch(() => toast.error(t('results.linkFailed')))
                }
                aria-label={t('results.openLink')}
                title={t('results.openLink')}
              >
                <ExternalLink className="size-3.5" />
              </Button>
            ) : (
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => setExpandedId(selected.id)}
                aria-label={t('results.expand')}
                title={t('results.expand')}
              >
                <Expand className="size-3.5" />
              </Button>
            )}
          </div>
          {selected.kind === 'code' ? (
            <pre
              key={selected.id}
              className="max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere px-4 pb-4 font-mono text-xs leading-relaxed select-text"
            >
              <code>{selected.code}</code>
            </pre>
          ) : externalUrl ? (
            <p className="px-3 pb-3 text-xs text-muted-foreground wrap-anywhere select-text">
              {externalUrl}
            </p>
          ) : selected.kind === 'image' && selected.url ? (
            <button
              className="block w-full cursor-zoom-in p-3 pt-0"
              type="button"
              onClick={() => setExpandedId(selected.id)}
              aria-label={t('results.expand')}
            >
              <img
                src={selected.url}
                alt={name}
                className="max-h-64 w-full rounded-xl object-contain"
              />
            </button>
          ) : (
            <div
              key={selected.id}
              className="h-64 overflow-auto text-sm select-text [&_.markdown]:text-sm"
            >
              <AttachmentPreviewBody
                docked
                source={preview}
                kind={classifyAttachmentPreview(
                  selected.name,
                  selected.fileType,
                  selected.mimeType
                )}
              />
            </div>
          )}
        </section>
        {section(resources.results, t('results.outputs'))}
        {section(resources.inputs, t('results.inputs'))}
      </div>
      <AttachmentPreviewDialog
        source={expanded ? preview : null}
        onClose={() => setExpandedId(undefined)}
      />
    </aside>
  )
}
