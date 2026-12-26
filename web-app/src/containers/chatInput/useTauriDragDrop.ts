import { useEffect, useRef, type RefObject } from 'react'
import { TauriEvent, type EventCallback } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'

import { isPlatformTauri } from '@/lib/platform/utils'
import { createSafeUnlisten } from '@/lib/tauriEvent'

type Options = {
  enabled: boolean
  target?: RefObject<HTMLElement | null>
  onDragOver: () => void
  onDragLeave: () => void
  onDrop: (paths: string[]) => void
}

type DragPosition = { position?: { x: number; y: number } }

function dropTarget({ position }: DragPosition) {
  if (!position) return null
  const scale = window.devicePixelRatio || 1
  return (
    document
      .elementFromPoint(position.x / scale, position.y / scale)
      ?.closest('[data-native-drop-target]') ?? null
  )
}

/**
 * Subscribe to Tauri's native drag-and-drop events for the current webview.
 *
 * Requires `dragDropEnabled: true` in `tauri.<platform>.conf.json` (the
 * change requires restarting the Tauri binary to take effect). On non-Tauri
 * platforms this hook is a no-op and the browser's HTML5 handlers continue
 * to work.
 *
 * The window-wide handler gets drops outside dedicated targets. Tauri
 * supplies physical client pixels, while elementFromPoint uses CSS pixels.
 */
export const useTauriDragDrop = ({
  enabled,
  target,
  onDragOver,
  onDragLeave,
  onDrop,
}: Options): void => {
  const onDragOverRef = useRef(onDragOver)
  const onDragLeaveRef = useRef(onDragLeave)
  const onDropRef = useRef(onDrop)

  useEffect(() => {
    onDragOverRef.current = onDragOver
    onDragLeaveRef.current = onDragLeave
    onDropRef.current = onDrop
  }, [onDragOver, onDragLeave, onDrop])

  useEffect(() => {
    if (!enabled || !isPlatformTauri()) return

    const detachments: Array<() => Promise<void>> = []
    let closed = false
    const cleanup = () => {
      closed = true
      for (const detach of detachments.splice(0)) void detach()
    }

    // The SDK's onDragDropEvent discards its four unlisten promises. Own each
    // registration so late registrations and rejected teardowns are handled.
    const setup = async () => {
      const webview = getCurrentWebview()
      const register = async <T>(
        event: TauriEvent,
        handler: EventCallback<T>
      ) => {
        const detach = createSafeUnlisten(await webview.listen(event, handler))
        if (closed) await detach()
        else detachments.push(detach)
      }
      const accepts = (payload: DragPosition) => {
        const zone = dropTarget(payload)
        return target ? !!zone && target.current === zone : !zone
      }
      const over: EventCallback<DragPosition> = ({ payload }) => {
        if (closed) return
        if (accepts(payload)) onDragOverRef.current()
        else onDragLeaveRef.current()
      }
      await Promise.all([
        register(TauriEvent.DRAG_ENTER, over),
        register(TauriEvent.DRAG_OVER, over),
        register(TauriEvent.DRAG_LEAVE, () => {
          if (!closed) onDragLeaveRef.current()
        }),
        register<DragPosition & { paths: string[] }>(
          TauriEvent.DRAG_DROP,
          ({ payload }) => {
            if (closed) return
            const accepted = accepts(payload)
            onDragLeaveRef.current()
            if (accepted && payload.paths.length)
              onDropRef.current([...payload.paths])
          }
        ),
      ])
    }
    void setup().catch((error) => {
      cleanup()
      console.error('Failed to attach Tauri drag-drop listener', error)
    })

    return cleanup
  }, [enabled, target])
}
