import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useRemoteMediaForm } from '@/hooks/useRemoteMediaForm'
import { DEFAULT_VIDEO_FORM, useVideoForm } from '@/hooks/useVideoForm'
import { useVideoGeneration } from '@/hooks/useVideoGeneration'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import {
  makeFakeDiffusion,
  makeStatus,
} from '@/lib/diffusion/__tests__/image-fixtures'
import { MINI } from '@/lib/video/magi2'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { useMediaCatalog } from '@/stores/media-catalog-store'
import { useVideoGenerationStore } from '@/stores/video-generation-store'
import { seedServiceHub } from '@/test/service-hub'

const frame = { path: '/data/first.png', width: 352, height: 640 }

describe('MAGI-2 Mini in the video form', () => {
  beforeEach(() => {
    seedServiceHub({ diffusion: makeFakeDiffusion() })
    useMediaCatalog.setState({ available: false, catalog: null })
    useImageGenerationStore.getState().reset()
    useVideoGenerationStore.getState().reset()
    useImageGenerationStore.setState({
      status: makeStatus({
        install: { state: 'not-installed' },
        magi2Mini: { imageToVideo: true },
      }),
    })
    useVideoSetting.setState({ selectedRemote: MINI, selectedArtifactId: null })
    useVideoForm.setState({
      ...DEFAULT_VIDEO_FORM,
      prompt: 'A skater by the sea',
      seedText: '42',
    })
    useRemoteMediaForm.setState({
      videoWorkflow: 'image-to-video',
      firstFrame: frame,
      video: { size: '352x640' },
    })
  })

  it('submits the local profile without a provider catalog or cloud options', () => {
    const { result } = renderHook(() => useVideoGeneration())
    expect(result.current.canGenerate).toBe(true)
    expect(result.current.seed).toBe(42)
    expect(result.current.request).toEqual({
      prompt: 'A skater by the sea',
      target: MINI,
      workflow: 'image-to-video',
      initImage: { path: frame.path },
      steps: 8,
      cfgScale: 0,
      width: 352,
      height: 640,
    })
    act(() => useImageGenerationStore.setState({ generating: true }))
    expect(result.current.disabledReason).toBe('busy')
  })

  it('holds Generate until the image is checked and the prompt is present', () => {
    const { result } = renderHook(() => useVideoGeneration())
    act(() =>
      useRemoteMediaForm
        .getState()
        .setFirstFrame({ ...frame, width: 0, height: 0 })
    )
    expect(result.current.disabledReason).toBe('noSource')
    act(() => {
      useRemoteMediaForm.getState().setFirstFrame(frame)
      useVideoForm.setState({ prompt: '  ' })
    })
    expect(result.current.disabledReason).toBe('emptyPrompt')
  })

  it('opens in text mode when a saved image mode has lost its Wan VAE', () => {
    useImageGenerationStore.setState({
      status: makeStatus({ magi2Mini: { imageToVideo: false } }),
    })
    const { result } = renderHook(() => useVideoGeneration())
    expect(result.current.request.workflow).toBe('create')
    expect(result.current.request.initImage).toBeUndefined()
    expect(result.current.canGenerate).toBe(true)
    expect(result.current.remote?.descriptor.workflows).toEqual(['create'])
  })

  it('drops the local first frame when switching to another provider', () => {
    useVideoSetting
      .getState()
      .setSelectedRemote({ provider: 'openrouter', model: 'google/veo-3.1' })
    expect(useRemoteMediaForm.getState().firstFrame).toBeNull()
  })
})
