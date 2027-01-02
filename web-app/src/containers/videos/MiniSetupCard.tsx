import { useEffect, useRef, useState } from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { IconDownload } from '@/components/icons/tabler'
import { Button } from '@/components/ui/button'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatBytes, formatProgressPair } from '@/lib/downloadFormat'
import { MINI } from '@/lib/video/magi2'
import type { MiniSetup } from '@/services/diffusion/types'
import { useImageGenerationStore } from '@/stores/image-generation-store'

const license =
  'https://huggingface.co/AtomicChat/MAGI-2-Mini/blob/0b480ead3137ebc0ab5bcd00d0b48dee090ef3f6/LICENSE'

function active(state: MiniSetup['state']) {
  return (
    state === 'checking' || state === 'downloading' || state === 'unpacking'
  )
}

/** The core owns the transfer. Reopening Videos reattaches to it. */
export function MiniSetupCard() {
  const { t } = useTranslation()
  const hub = useServiceHub()
  const [offer, setOffer] = useState<MiniSetup>({ state: 'hidden' })
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState(false)
  const submit = useRef<() => void>(() => {})
  useEffect(() => {
    const service = hub.diffusion()
    if (!service.miniSetup) return
    let current: MiniSetup = { state: 'hidden' }
    let timer: ReturnType<typeof setTimeout>
    let generation = 0
    async function request(action: 'status' | 'install' | 'cancel') {
      const id = ++generation
      clearTimeout(timer)
      if (action !== 'status') setWaiting(true)
      try {
        const next = await service.miniSetup!(
          action,
          'version' in current ? current.version : undefined
        )
        if (id !== generation) return
        if (next.state === 'ready') {
          const status = await service.getStatus()
          if (id !== generation) return
          useImageGenerationStore.setState({ status })
          if (status.magi2Mini && 'update' in current && !current.update)
            useVideoSetting.getState().setSelectedRemote(MINI)
        }
        setError(false)
        current = next
        setOffer(next)
        if (active(next.state))
          timer = setTimeout(() => void request('status'), 1000)
      } catch {
        if (id !== generation) return
        setError(true)
        timer = setTimeout(() => void request('status'), 4000)
      } finally {
        if (id === generation) setWaiting(false)
      }
    }
    submit.current = () =>
      void request(active(current.state) ? 'cancel' : 'install')
    void request('status')
    return () => {
      generation++
      clearTimeout(timer)
    }
  }, [hub])

  if (!('version' in offer)) return null
  const { state, totalBytes, receivedBytes } = offer
  const metal = offer.backend === 'metal'
  const gb = metal ? 65 : 80
  const issue = metal && offer.issue === 'runtime' ? 'metalRuntime' : offer.issue ?? 'download'
  const busy = active(state)
  const action = busy
    ? 'pause'
    : state === 'paused'
      ? 'resume'
      : state === 'failed'
        ? 'retry'
        : offer.update
          ? 'update'
          : 'install'
  return (
    <section
      className="mx-4 my-3 shrink-0 space-y-2 rounded-xl border p-4"
      data-testid="mini-setup"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-medium">MAGI-2 Mini</div>
          <div className="text-xs text-muted-foreground">
            {t('videos:mini.setup.info', { backend: metal ? 'Apple Metal' : 'NVIDIA CUDA' })}
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="mini-install"
          disabled={waiting || state === 'unpacking'}
          onClick={() => submit.current()}
        >
          {state === 'available' && <IconDownload className="size-4" />}
          {t(`videos:mini.setup.${action}`)}
          {state === 'available' && ' · ' + formatBytes(totalBytes) + ' GiB'}
        </Button>
      </div>
      {state === 'available' && (
        <p className="text-xs text-muted-foreground">
          {t('videos:mini.setup.storage', { gb })}{' '}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => void openUrl(license)}
          >
            {t('videos:mini.setup.license')}
          </button>
        </p>
      )}
      {(busy || state === 'paused') && (
        <div className="space-y-1">
          <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
            <span>{busy && t(`videos:mini.setup.${state}`)}</span>
            <span className="tabular-nums">
              {formatProgressPair(receivedBytes, totalBytes).replace(
                / GB$/,
                ' GiB'
              )}
            </span>
          </div>
          <progress
            aria-label="MAGI-2 Mini"
            value={receivedBytes}
            max={totalBytes}
            className="block h-1 w-full accent-primary"
          />
        </div>
      )}
      {(error || state === 'failed') && (
        <p className="text-xs text-destructive" role="alert">
          {t(`videos:mini.setup.${issue}`, { gb })}
        </p>
      )}
    </section>
  )
}
