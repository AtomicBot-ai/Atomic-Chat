import { useEffect, useRef } from 'react'
import { queuedCapture } from '@/lib/telemetry-queue'

export function usePiScreenView(
  surface: 'home' | 'project' | 'thread',
  key: string | undefined
) {
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (key !== undefined && key !== previous.current)
      queuedCapture('atomic_agent_screen_viewed', {
        agent_surface: surface,
        is_agent_mode: true,
      })
    previous.current = key
  }, [key, surface])
}
