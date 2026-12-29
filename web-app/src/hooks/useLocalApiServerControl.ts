import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { useAppState } from '@/hooks/useAppState'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useServiceHub } from '@/hooks/useServiceHub'
import { withDraftWatchdog } from '@/lib/model-load-watchdog'
import {
  hydrateActiveModelsForRunningServer,
  syncActiveModelsFromEngines,
} from '@/utils/activeModelsSync'
import {
  ensureModelForServer,
  resolveServerModels,
} from '@/utils/ensureModelForServer'
import {
  hasResidentEmbeddingModel,
  hasResidentMediaModel,
  setLocalApiServerRunning,
  stopLocalApiServer,
} from '@/utils/localApiServerControl'
import {
  resumeServedHelperModels,
  turnOffLocalApiServer,
} from '@/utils/turnOffLocalApiServer'

type StartOptions = {
  /**
   * Load a chat model first when none is running. Defaults to `true`; skipped
   * while an image or video model is resident, or an embedding model is
   * switched on: the server serves those by itself, and a chat model could
   * evict them.
   */
  ensureModel?: boolean
}

/**
 * Start/stop control for the Local API Server, with the model-loading step,
 * the toast taxonomy and the "starting…" states the UI needs.
 *
 * Extracted from `LocalApiServerPanel` so the API screen and the Integrations
 * status row share one implementation instead of a third copy.
 */
export function useLocalApiServerControl() {
  const serviceHub = useServiceHub()
  const { serverStatus, setServerStatus } = useAppState()
  const setLastServerModels = useLocalApiServer(
    (state) => state.setLastServerModels
  )
  const [isModelLoading, setIsModelLoading] = useState(false)

  const refreshStatus = useCallback(async () => {
    const before = useAppState.getState().serverStatus
    if (before === 'pending') return
    try {
      const running = await serviceHub.app().getServerStatus()
      // A newer start or stop takes priority over an in-flight status read.
      if (useAppState.getState().serverStatus !== before) return
      setServerStatus(running ? 'running' : 'stopped')
      if (running) {
        await hydrateActiveModelsForRunningServer(serviceHub.models())
      }
    } catch (error) {
      console.error('Failed to check server status:', error)
    }
  }, [serviceHub, setServerStatus])

  // The server can be started or stopped from outside this window (tray, CLI,
  // another view), so re-check whenever the window regains focus.
  useEffect(() => {
    void refreshStatus()
    const handleFocus = () => void refreshStatus()
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [refreshStatus])

  const start = useCallback(
    async ({ ensureModel = true }: StartOptions = {}) => {
      // Read at call time: a restart right after Configuration or Engine &
      // model saved new values must not start with the ones from the render
      // before (a false "different port" warning, the previous model).
      const { serverPort, defaultModelLocalApiServer } =
        useLocalApiServer.getState()
      const requestedPort = serverPort
      toast.info('Starting server...', {
        description: `Attempting to start server on port ${serverPort}`,
      })
      setServerStatus('pending')

      try {
        if (
          ensureModel &&
          !(await hasResidentMediaModel(serviceHub.diffusion())) &&
          !(await hasResidentEmbeddingModel(serviceHub.embedding()))
        ) {
          // ATO-270: the model load has no timeout of its own; without this
          // watchdog a stuck backend leaves the button spinning forever.
          const result = await withDraftWatchdog(
            (watch) => ensureModelForServer({
              modelsService: serviceHub.models(),
              modelOverride: defaultModelLocalApiServer,
              onLoadStart: (provider, id) => {
                if (provider === 'atomic-engine') watch(serviceHub, id)
                setIsModelLoading(true)
              },
              onLoadEnd: () => setIsModelLoading(false),
            }),
            'Timed out waiting for the model to finish loading.'
          )
          if (result.status === 'no_model_available') {
            throw new Error('No model available to load')
          }

          const activeModels = await serviceHub.models().getActiveModels()
          if (activeModels && activeModels.length > 0) {
            // Both llama.cpp providers list the same models folder, so "a
            // provider that has this id" named TurboQuant for a model the
            // default provider was running, and the Server card showed the
            // wrong engine. Record the provider whose engine holds the session.
            const serverModels = await resolveServerModels(
              activeModels,
              serviceHub.models(),
              defaultModelLocalApiServer?.provider
            )
            if (serverModels.length > 0) setLastServerModels(serverModels)
          }
          syncActiveModelsFromEngines(activeModels || [])
        }

        await setLocalApiServerRunning(true)
        void resumeServedHelperModels(serviceHub)

        // The core falls back to a free port when the configured one is taken, and the store
        // follows it. Until now that happened in silence: the user points Codex, OpenCode or a
        // script at the port they set, gets a refused connection, and has nothing on screen that
        // explains why. Say it, and say it long enough to be read.
        const boundPort = useLocalApiServer.getState().serverPort
        if (boundPort && boundPort !== requestedPort) {
          toast.warning('Server started on a different port', {
            description: `Port ${requestedPort} was already in use, so the server is listening on ${boundPort}. Point anything you configured for ${requestedPort} at the new port.`,
            duration: 30000,
          })
        }
      } catch (error: unknown) {
        console.error('Error starting server or model:', error)
        setIsModelLoading(false)
        toast.dismiss()
        reportStartFailure(error, serverPort)
      }
    },
    [serviceHub, setLastServerModels, setServerStatus]
  )

  // Turning the server off lets the models it served go too
  // (`turnOffLocalApiServer`); a restart passes `keepModels`, since it only
  // brings the server back with a new host, key or model.
  const stop = useCallback(
    async ({ keepModels = false }: { keepModels?: boolean } = {}) => {
      try {
        if (keepModels) await setLocalApiServerRunning(false)
        else await turnOffLocalApiServer(serviceHub)
      } catch (error) {
        console.error('Error stopping server:', error)
      }
    },
    [serviceHub]
  )

  const isRunning = serverStatus !== 'stopped'

  const toggle = useCallback(async () => {
    if (serverStatus === 'stopped') await start()
    else await stop()
  }, [serverStatus, start, stop])

  return {
    status: serverStatus,
    isRunning,
    isModelLoading,
    isBusy: serverStatus === 'pending' || isModelLoading,
    start,
    stop,
    toggle,
    refreshStatus,
  }
}

/** The error taxonomy the settings panel had; kept verbatim. */
function reportStartFailure(error: unknown, serverPort: number) {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error)

  if (message.includes('Address already in use')) {
    toast.error('Port has been occupied', {
      description: `Port ${serverPort} is already in use. Please try a different port.`,
    })
  } else if (message.includes('Invalid or inaccessible model path')) {
    toast.error('Invalid or inaccessible model path', { description: message })
  } else if (message.includes('model')) {
    toast.error('Failed to start model', { description: message })
  } else {
    toast.error('Failed to start server', { description: message })
  }
}

export { stopLocalApiServer }
