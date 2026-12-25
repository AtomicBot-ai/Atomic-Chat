import {
  IconArrowRight,
  IconCircleCheck,
  IconCircleX,
} from '@/components/icons/tabler'
import { Link } from '@tanstack/react-router'
import { useMemo } from 'react'

import { Button } from '@/components/ui/button'
import { route } from '@/constants/routes'
import { Card, CardItem } from '@/containers/Card'
import { CopyButton } from '@/containers/CopyButton'
import { useAppState } from '@/hooks/useAppState'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useLocalApiServerControl } from '@/hooks/useLocalApiServerControl'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { getLocalApiServerUrl } from '@/utils/localApiServerControl'

type ImageApiSettingsCardProps = {
  variant?: 'default' | 'embedded'
  /** Which public route the card describes: `/images/generations` or `/videos`. */
  resource?: 'images' | 'videos'
}

const RESOURCES = {
  images: {
    path: '/images/generations',
    title: 'settings:media.apiTitle',
    copyEndpoint: 'settings:media.apiCopyEndpoint',
    modelLoaded: 'settings:media.apiModelLoaded',
    modelMissing: 'settings:media.apiModelMissing',
    request: 'settings:media.apiRequestContract',
    response: 'settings:media.apiResponseContract',
    error: 'settings:media.apiErrorContract',
    curlBody:
      '{"prompt":"A paper boat on a moonlit lake","size":"1024x1024","response_format":"b64_json"}',
  },
  videos: {
    path: '/videos',
    title: 'settings:media.videoApiTitle',
    copyEndpoint: 'settings:media.videoApiCopyEndpoint',
    modelLoaded: 'settings:media.videoApiModelLoaded',
    modelMissing: 'settings:media.videoApiModelMissing',
    request: 'settings:media.videoApiRequestContract',
    response: 'settings:media.videoApiResponseContract',
    error: 'settings:media.videoApiErrorContract',
    curlBody: '{"prompt":"A paper boat drifting across a moonlit lake","seconds":"2","size":"768x512"}',
  },
} as const

/**
 * The endpoint shown above answers nothing while the Local API Server is down,
 * so the card says so and starts it in place. No chat model is loaded for it:
 * the route needs the image or video model, and a chat model could evict it.
 */
function StartServerAction() {
  const { t } = useTranslation()
  const server = useLocalApiServerControl()
  const pending = server.status === 'pending'

  return (
    <div
      className="flex min-w-0 flex-col gap-2 pt-3"
      data-testid="image-api-server-stopped"
    >
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <IconCircleX size={14} className="shrink-0" />
        <span className="min-w-0">{t('settings:media.apiServerStopped')}</span>
      </span>
      <Button
        variant="outline"
        size="sm"
        className="w-full min-w-0 rounded-full"
        disabled={pending}
        onClick={() => void server.start({ ensureModel: false })}
        data-testid="image-api-start-server"
      >
        <span className="truncate">
          {pending
            ? t('settings:localApiServer.startingServer')
            : t('settings:localApiServer.startServer')}
        </span>
      </Button>
    </div>
  )
}

/**
 * Discoverability for the public image endpoint. The model controls and the
 * server settings stay on their existing screens; this card describes the
 * shared route and reflects whether its two prerequisites are currently
 * available. The embedded one on the Images and Video pages can also start a
 * stopped server.
 */
export function ImageApiSettingsCard({
  variant = 'default',
  resource = 'images',
}: ImageApiSettingsCardProps) {
  const { t } = useTranslation()
  const serverStatus = useAppState((state) => state.serverStatus)
  const model = useImageGenerationStore((state) => state.status?.model)
  const { serverHost, serverPort, apiPrefix, apiKey } = useLocalApiServer()
  const spec = RESOURCES[resource]

  const endpoint = useMemo(
    () => `${getLocalApiServerUrl().replace(/\/+$/, '')}${spec.path}`,
    // getLocalApiServerUrl reads the same persisted store values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverHost, serverPort, apiPrefix, spec.path]
  )
  const serverReady = serverStatus === 'running'
  // The route needs a model of its own kind: a resident image model does not serve /videos.
  const modelReady =
    model?.state === 'loaded' &&
    (model.loaded?.modality ?? 'image') ===
      (resource === 'videos' ? 'video' : 'image')
  const authRequired = apiKey.trim().length > 0
  const embedded = variant === 'embedded'
  const curl = [
    `curl -X POST '${endpoint}' \\`,
    `  -H 'Content-Type: application/json' \\`,
    ...(authRequired ? [`  -H 'Authorization: Bearer YOUR_API_KEY' \\`] : []),
    `  -d '${spec.curlBody}'`,
  ].join('\n')

  if (embedded) {
    return (
      <Card
        title={t(spec.title)}
        className="w-full min-w-0 rounded-xl border border-border/60 bg-card/60 p-3 text-muted-foreground"
      >
        <div
          className="min-w-0"
          data-testid="image-api-settings-card"
          data-variant={variant}
          data-resource={resource}
        >
          <CardItem
            align="start"
            className="min-w-0 flex-col items-stretch gap-2 [&>div:first-child]:w-full [&>div:first-child]:min-w-0"
            title={t('settings:media.apiEndpoint')}
            description={
              <span
                className="block max-w-full break-all font-mono text-xs"
                data-testid="image-api-endpoint"
              >
                {endpoint}
              </span>
            }
          />
          <div
            className="grid min-w-0 grid-cols-2 gap-2 pt-3"
            data-testid="image-api-embedded-actions"
          >
            <CopyButton
              text={endpoint}
              ariaLabel={t(spec.copyEndpoint)}
              label={t('common:copy')}
              className="w-full min-w-0 rounded-full"
            />
            <Button
              asChild
              variant="outline"
              size="sm"
              className="w-full min-w-0 rounded-full"
            >
              <Link to={route.settings.media}>
                <span className="truncate">{t('settings:media.apiMore')}</span>
                <IconArrowRight size={14} />
              </Link>
            </Button>
          </div>
          {!serverReady && <StartServerAction />}
        </div>
      </Card>
    )
  }

  return (
    <Card title={t(spec.title)}>
      <div
        data-testid="image-api-settings-card"
        data-variant={variant}
        data-resource={resource}
      >
        <CardItem
          align="start"
          title={t('settings:media.apiEndpoint')}
          description={
            <span
              className="block break-all font-mono text-xs"
              data-testid="image-api-endpoint"
            >
              {endpoint}
            </span>
          }
          actions={
            <CopyButton
              text={endpoint}
              ariaLabel={t(spec.copyEndpoint)}
            />
          }
        />

        <CardItem
          align="start"
          title={t('settings:media.apiRequirements')}
          description={
            <span className="block space-y-1 text-sm">
              <span className="flex min-w-0 items-center gap-1.5">
                {serverReady ? (
                  <IconCircleCheck
                    size={15}
                    className="shrink-0 text-primary"
                  />
                ) : (
                  <IconCircleX
                    size={15}
                    className="shrink-0 text-muted-foreground"
                  />
                )}
                {serverReady
                  ? t('settings:media.apiServerRunning')
                  : t('settings:media.apiServerStopped')}
              </span>
              <span className="flex min-w-0 items-center gap-1.5">
                {modelReady ? (
                  <IconCircleCheck
                    size={15}
                    className="shrink-0 text-primary"
                  />
                ) : (
                  <IconCircleX
                    size={15}
                    className="shrink-0 text-muted-foreground"
                  />
                )}
                {modelReady ? t(spec.modelLoaded) : t(spec.modelMissing)}
              </span>
              <span className="block pt-1">
                {t('settings:media.apiRequirementsHint')}
              </span>
            </span>
          }
          actions={
            <Button asChild variant="outline" size="sm">
              <Link to={route.api.index}>
                {t('settings:media.apiOpenSettings')}
                <IconArrowRight size={14} />
              </Link>
            </Button>
          }
        />

        <CardItem
          align="start"
          title={t('settings:media.apiAuthentication')}
          description={
            authRequired
              ? t('settings:media.apiAuthRequired')
              : t('settings:media.apiAuthDisabled')
          }
        />

        <div className="mt-3 min-w-0 border-b border-border/40 pb-3">
          <h2 className="font-medium text-foreground">
            {t('settings:media.apiContract')}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed">
            {t(spec.request)}
          </p>
          <p className="mt-1 text-sm leading-relaxed">
            {t(spec.response)}
          </p>
          <p className="mt-1 text-sm leading-relaxed">
            {t(spec.error)}
          </p>
        </div>

        <div className="mt-3 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-medium text-foreground">
              {t('settings:media.apiCurlExample')}
            </h2>
            <CopyButton
              text={curl}
              ariaLabel={t('settings:media.apiCopyCurl')}
            />
          </div>
          <pre
            className="mt-2 max-w-full overflow-x-auto rounded-md bg-secondary/60 p-3 text-xs leading-relaxed text-foreground"
            data-testid="image-api-curl"
          >
            <code>{curl}</code>
          </pre>
        </div>
      </div>
    </Card>
  )
}

export default ImageApiSettingsCard
