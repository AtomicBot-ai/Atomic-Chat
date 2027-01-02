import type { RemoteMediaGroup } from '@/hooks/useRemoteMedia'
import type { MediaTarget, VideoModelDescriptor } from '@/services/media/types'

/** Reserved local target. It is never registered in the user's cloud provider list. */
export const MINI = {
  provider: 'atomic-magi2-local',
  model: 'magi2-38e-video-8',
}

export const isMini = (target?: MediaTarget | null) =>
  target?.provider === MINI.provider && target.model === MINI.model

/** Reuse the studio's two-workflow form. The core owns the fixed sampling and sound profile. */
export function miniGroup(imageToVideo: boolean, backend: 'metal' | 'cuda' = 'cuda'): RemoteMediaGroup {
  const descriptor: VideoModelDescriptor = {
    id: MINI.model,
    name: 'MAGI-2 Mini',
    kind: 'video',
    api: 'sd-magi2-video',
    source: 'live',
    workflows: imageToVideo ? ['create', 'image-to-video'] : ['create'],
    params: {
      sizes: { values: ['640x352', '352x640'], default: '640x352' },
      seed: true,
    },
  }
  return {
    miniBackend: backend,
    provider: {
      provider: MINI.provider,
      active: true,
      settings: [],
      models: [],
    },
    models: [{ model: { id: MINI.model, kind: 'video' }, descriptor }],
  }
}
