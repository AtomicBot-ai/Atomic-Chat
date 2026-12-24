import { useHubSetup } from '@/containers/onboarding/SetupContext'
import { useNavigate } from '@tanstack/react-router'
import { IconExternalLink } from '@/components/icons/tabler'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/containers/CopyButton'
import EmbeddingModelCard from '@/containers/EmbeddingModelCard'
import { ModelLogo } from '@/containers/ModelLogo'
import { route } from '@/constants/routes'
import { useEmbeddingEngineReadiness } from '@/hooks/useEmbeddingEngineReadiness'
import { EMBEDDING_MODEL_ID } from '@/constants/models'
import { useEmbeddingModel } from '@/hooks/useEmbeddingModel'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { EMBEDDING_ENGINE, EMBEDDING_ENGINE_UI } from '@/lib/embedding/engine'
import { EMBEDDING_EXAMPLE_TEXT } from '@/lib/embedding/examples'
import type { LocalEmbeddingModel } from '@/lib/embedding/models'
import { embeddingIconKey } from '@/lib/model-logo'
import { cn } from '@/lib/utils'
import {
  embeddingDiskBytes,
  embeddingQuantLabel,
  type EmbeddingCatalogModel,
} from '@/services/embedding-catalog-registry'

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(2)
const tokens = (count: number) => count.toLocaleString()

/** A document prefix with a title slot, as EmbeddingGemma's `title: none | text: `. */
const hasTitleSlot = (prefix: string) => /title:\s*none/i.test(prefix)

export type EmbeddingModelDetailPanelProps = {
  model: EmbeddingCatalogModel | null
  className?: string
}

/**
 * The right-hand panel for an embedding model, shaped like the other
 * categories': the download with its size (projector included), or — once
 * the model is on disk — the way to the llama.cpp provider page that starts
 * it; then what goes in and comes out (inputs, vector length and the shorter
 * lengths a client may cut it to, the context it is started with against the
 * model's maximum, pooling), the prefixes the model expects in front of each
 * text with an example of each, and the repo's README at the pinned revision.
 */
/**
 * The size on disk, or while the model downloads how much of it has arrived:
 * the readout takes the size's place so the row keeps its height.
 */
function DownloadSize({ model }: { model: EmbeddingCatalogModel }) {
  const { t } = useTranslation()
  const { downloading, currentBytes, totalBytes } = useEmbeddingModel(model)
  return (
    <span
      className="min-w-0 truncate whitespace-nowrap text-xs tabular-nums text-muted-foreground"
      aria-live={downloading ? 'polite' : undefined}
    >
      {downloading
        ? t('settings:embedding.progress', {
            current: gb(currentBytes),
            total: gb(totalBytes),
          })
        : t('settings:embedding.diskSize', {
            size: gb(embeddingDiskBytes(model)),
          })}
    </span>
  )
}

export function EmbeddingModelDetailPanel({
  model,
  className,
}: EmbeddingModelDetailPanelProps) {
  if (!model) return <EmptyPanel className={className} />
  return <ModelPanel model={model} className={className} />
}

/**
 * The right-hand panel for an embedding GGUF among the user's llama.cpp
 * models: what it is (for the document-search model, that chats load it by
 * themselves), where it lies, and the way to the llama.cpp provider page,
 * where Start serves it on the API like a catalog model.
 */
export function LocalEmbeddingModelDetailPanel({
  model,
  className,
}: {
  model: LocalEmbeddingModel
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const documentSearch = model.id === EMBEDDING_MODEL_ID
  const setup = useHubSetup()
  const openProvider = (download = false) => {
    if (setup)
      return setup.open('provider', {
        providerName: EMBEDDING_ENGINE,
        download,
      })
    void navigate({
      to: route.settings.providers,
      params: { providerName: EMBEDDING_ENGINE },
    })
  }

  return (
    <div
      className={cn('flex flex-col gap-4 p-6', className)}
      data-testid={`embedding-local-panel-${model.id}`}
    >
      <header className="flex items-start gap-3">
        <ModelLogo name={model.name} />
        <div className="min-w-0 flex-1">
          <h1
            className="min-w-0 truncate text-xl font-semibold"
            title={model.name}
          >
            {model.name}
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            {documentSearch
              ? t('settings:embedding.documentSearchModel')
              : t('settings:embedding.localModel')}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => openProvider()}
        >
          {t('hub:open')}
        </Button>
      </header>

      <p className="text-sm text-muted-foreground">
        {documentSearch
          ? t('hub:embeddingLocalDocumentSearch')
          : t('hub:embeddingLocalModel')}{' '}
        {t('hub:embeddingLocalServe', { engine: EMBEDDING_ENGINE_UI.name })}
      </p>

      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-3 text-sm font-medium">{t('hub:details')}</h2>
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <DetailCell label={t('hub:embeddingModelId')}>
            <span className="font-mono" title={model.id}>
              {model.id}
            </span>
          </DetailCell>
          <DetailCell label={t('hub:embeddingFile')}>
            <span className="font-mono font-normal" title={model.model_path}>
              {model.model_path}
            </span>
          </DetailCell>
        </dl>
      </section>
    </div>
  )
}

function EmptyPanel({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'flex h-full items-center justify-center p-6 text-sm text-muted-foreground',
        className
      )}
    >
      {t('hub:selectModel')}
    </div>
  )
}

function ModelPanel({
  model,
  className,
}: {
  model: EmbeddingCatalogModel
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const readiness = useEmbeddingEngineReadiness(model)

  const languages =
    model.languages === 'multilingual'
      ? t('settings:embedding.multilingual')
      : model.languages.toUpperCase()

  const setup = useHubSetup()
  const openProvider = (download = false) => {
    if (setup)
      return setup.open('provider', {
        providerName: EMBEDDING_ENGINE,
        download,
      })
    void navigate({
      to: route.settings.providers,
      params: { providerName: EMBEDDING_ENGINE },
    })
  }

  const prompts = (['query', 'document'] as const).flatMap((kind) => {
    const text = model.prompts?.[kind]
    return text ? [{ kind, text }] : []
  })
  const prefixesNote =
    prompts.length > 1
      ? 'hub:embeddingPrefixesNote.both'
      : prompts[0]?.kind === 'query'
        ? 'hub:embeddingPrefixesNote.query'
        : 'hub:embeddingPrefixesNote.document'

  return (
    <div className={cn('flex flex-col gap-4 p-6', className)}>
      <header className="flex items-start gap-3">
        <ModelLogo
          icon={embeddingIconKey(model)}
          name={model.name}
          author={model.repo.split('/')[0]}
        />
        <div className="min-w-0 flex-1">
          <h1
            className="min-w-0 truncate text-xl font-semibold"
            title={model.name}
          >
            {model.name}
          </h1>
          <p className="truncate text-xs text-muted-foreground">{model.repo}</p>
        </div>
        <a
          href={`https://huggingface.co/${model.repo}`}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0"
        >
          <Button variant="outline" size="sm" className="gap-1.5">
            <IconExternalLink size={14} />
            {t('hub:openOnWeb')}
          </Button>
        </a>
      </header>

      <p className="text-sm text-muted-foreground">{model.description}</p>

      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-3 text-sm font-medium">{t('hub:downloadOptions')}</h2>
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
          data-testid={`embedding-download-${model.id}`}
        >
          <span className="flex min-w-0 flex-1 basis-56 items-center gap-2 rounded-md bg-muted/40 px-2 py-2">
            <span className="shrink-0 rounded-[5px] bg-secondary px-[7px] py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
              {embeddingQuantLabel(model)}
            </span>
            <DownloadSize model={model} />
          </span>
          <span className="ml-auto flex shrink-0 items-center">
            <EmbeddingModelCard
              model={model}
              onOpen={() => openProvider()}
              onDownloadStarted={setup ? () => openProvider(true) : undefined}
            />
          </span>
        </div>
        {readiness.kind === 'needs_update' && (
          <p
            className="mt-3 text-xs text-amber-600 dark:text-amber-400"
            role="status"
          >
            {t('settings:embedding.requiresEngineNotice', {
              engine: EMBEDDING_ENGINE_UI.name,
              version: readiness.required,
            })}
          </p>
        )}
      </section>

      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-3 text-sm font-medium">{t('hub:details')}</h2>
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <DetailCell label={t('hub:embeddingInputs')}>
            <span
              className="flex flex-wrap gap-1"
              data-testid={`embedding-modalities-${model.id}`}
            >
              {model.modalities.map((modality) => (
                <span
                  key={modality}
                  className="rounded-[5px] bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                >
                  {t(`hub:embeddingModality.${modality}`)}
                </span>
              ))}
            </span>
          </DetailCell>
          <DetailCell label={t('hub:embeddingDimensions')}>
            {model.dims}
          </DetailCell>
          <DetailCell
            label={t('hub:embeddingConfiguredContext')}
            hint={
              model.max_context > model.context
                ? t('hub:embeddingContextMax', {
                    tokens: tokens(model.max_context),
                  })
                : t('hub:embeddingContextIsMax')
            }
          >
            {t('settings:embedding.context', {
              tokens: tokens(model.context),
            })}
          </DetailCell>
          {model.matryoshka_dims && (
            <DetailCell
              label={t('hub:embeddingShorterDims')}
              hint={t('hub:embeddingShorterDimsNote', { dims: model.dims })}
              className="col-span-2"
            >
              <span data-testid={`embedding-shorter-dims-${model.id}`}>
                {model.matryoshka_dims.join(', ')}
              </span>
            </DetailCell>
          )}
          <DetailCell
            label={t('hub:embeddingPooling')}
            hint={t('hub:embeddingPoolingHint')}
          >
            <span className="font-mono">{model.pooling}</span>
          </DetailCell>
          <DetailCell label={t('hub:parameters')}>{model.params}</DetailCell>
          <DetailCell label={t('hub:languages')}>{languages}</DetailCell>
          <DetailCell label={t('hub:license')}>{model.license}</DetailCell>
        </dl>
      </section>

      {prompts.length > 0 && (
        <section
          className="rounded-lg border border-border bg-card p-4"
          data-testid={`embedding-prompts-${model.id}`}
        >
          <h2 className="mb-1 text-sm font-medium">
            {t('hub:embeddingPrefixes')}
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">
            {t(prefixesNote)}
          </p>
          <div className="flex flex-col gap-2">
            {prompts.map(({ kind, text }) => {
              const label =
                kind === 'query'
                  ? t('hub:embeddingPromptQuery')
                  : t('hub:embeddingPromptDocument')
              return (
                <div
                  key={kind}
                  className="flex items-start gap-2 rounded-md bg-muted/40 p-3"
                  data-testid={`embedding-prefix-${kind}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <code className="mt-1 block whitespace-pre-wrap break-all font-mono text-xs text-foreground">
                      {text}
                    </code>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t('hub:embeddingPrefixExample')}{' '}
                      <code className="whitespace-pre-wrap break-all font-mono text-foreground">
                        {text}
                        {EMBEDDING_EXAMPLE_TEXT[kind]}
                      </code>
                    </p>
                    {kind === 'document' && hasTitleSlot(text) && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t('hub:embeddingPrefixTitleHint')}
                      </p>
                    )}
                  </div>
                  <CopyButton
                    text={text}
                    ariaLabel={t('hub:embeddingCopyPrefix', { name: label })}
                  />
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}

/** One fact; `hint` says what it means for a client, under the value. */
function DetailCell({
  label,
  hint,
  className,
  children,
}: {
  label: string
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('rounded-md bg-muted/40 p-3', className)}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-sm font-semibold text-foreground">
        {children}
      </dd>
      {hint && <dd className="mt-1 text-muted-foreground">{hint}</dd>}
    </div>
  )
}
