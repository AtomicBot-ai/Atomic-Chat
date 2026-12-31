import type { ServiceHub } from '@/services'
import { MODEL_LOAD_WATCHDOG_MS, OPERATION_TIMED_OUT_CODE } from '@/lib/utils'

// The server can select its model asynchronously. Start the deadline before
// selection, then watch optional draft transfers only for an atomic-engine load.
export async function withDraftWatchdog<T>(
  start: (watch: (hub: ServiceHub, modelId: string) => void) => Promise<T>,
  message: string,
  code = OPERATION_TIMED_OUT_CODE
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  let unlisten: (() => void) | undefined
  let expire: () => void
  const deadline = new Promise<never>((_, reject) => {
    expire = () => {
      reject(Object.assign(new Error(message), { code }))
      cancel?.()
    }
    timer = setTimeout(expire, MODEL_LOAD_WATCHDOG_MS)
  })
  function watch(serviceHub: ServiceHub, modelId: string) {
    // A delayed lookup must not start a new transfer after a timeout.
    if (timer === undefined) throw Object.assign(new Error(message), { code })
    cancel = () => {
      void serviceHub
        .models()
        .cancelModelLoad('atomic-engine', modelId)
        .catch((error) => {
          console.warn('[atomic-engine] failed to cancel timed-out load:', error)
        })
    }
    // A queued load can see a different draft finish before its own starts.
    const transferred = new Map<string, number>()
    void serviceHub
      .events()
      .listen<{ taskId: string; transferred: number }>(
        'atomic-core://download:progress',
        ({ payload }) => {
          if (
            timer === undefined ||
            !/^atomic-engine-(dflash2|r2)-/.test(payload.taskId) ||
            payload.transferred <= (transferred.get(payload.taskId) ?? 0)
          )
            return
          transferred.set(payload.taskId, payload.transferred)
          clearTimeout(timer)
          timer = setTimeout(expire, MODEL_LOAD_WATCHDOG_MS)
        }
      )
      .then((stop) => {
        if (timer === undefined) stop()
        else unlisten = stop
      })
      .catch((error) => {
        console.warn('[atomic-engine] could not watch draft progress:', error)
      })
  }
  try {
    return await Promise.race([start(watch), deadline])
  } finally {
    clearTimeout(timer)
    timer = undefined
    unlisten?.()
  }
}
