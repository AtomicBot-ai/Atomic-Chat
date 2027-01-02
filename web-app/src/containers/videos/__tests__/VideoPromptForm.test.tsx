import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  makeFakeDiffusion,
  makeStatus,
  type FakeDiffusion,
} from '@/lib/diffusion/__tests__/image-fixtures'
import {
  LTX_Q4_ID,
  makeVideoCapabilities,
  makeVideoEstimate,
  makeVideoLoadedStatus,
  makeWanCapabilities,
} from '@/lib/diffusion/__tests__/video-fixtures'
import { seedServiceHub } from '@/test/service-hub'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      key === 'videos:form.durationSeconds'
        ? `${values?.seconds}s`
        : key === 'videos:form.durationFrames'
          ? `${values?.frames} frames`
          : key === 'images:size.megapixels'
            ? `${values?.mp} MP`
            : key === 'videos:form.fps'
              ? `${values?.fps} fps`
              : key === 'videos:estimate.duration'
                ? `Takes ${values?.range}`
                : key === 'videos:estimate.exceeds'
                  ? `Needs ${values?.required} GB, ${values?.available} GB available`
                  : key.startsWith('videos:estimate.units.')
                    ? key.slice('videos:estimate.units.'.length)
                    : key,
  }),
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}))
vi.mock('@/lib/notifications', () => ({ notifyUnlessWatching: vi.fn() }))
vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: vi.fn(async () => true) }))
vi.mock('@/containers/images/ImageModelSelector', () => ({
  ImageModelSelector: () => <div data-testid="image-model-selector" />,
}))

import { DEFAULT_VIDEO_FORM, useVideoForm } from '@/hooks/useVideoForm'
import { useImageSetting } from '@/hooks/useImageSetting'
import { useRemoteMediaForm } from '@/hooks/useRemoteMediaForm'
import { MINI } from '@/lib/video/magi2'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { useVideoGenerationStore } from '@/stores/video-generation-store'
import { VideoPromptForm } from '../VideoPromptForm'
import enCommon from '@/locales/en/common.json'
import enVideos from '@/locales/en/videos.json'
import ruCommon from '@/locales/ru/common.json'
import ruVideos from '@/locales/ru/videos.json'

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('VideoPromptForm', () => {
  let fake: FakeDiffusion

  beforeAll(() => {
    global.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.clear()
    await useVideoForm.persist.rehydrate()
    await useImageSetting.persist.rehydrate()
    await useVideoSetting.persist.rehydrate()
    useVideoForm.setState({ ...DEFAULT_VIDEO_FORM })
    useImageSetting.setState({ advancedOpen: false, offloadOverride: 'auto' })
    useVideoSetting.setState({ selectedArtifactId: LTX_Q4_ID, selectedRemote: null, advancedOpen: false })
    useRemoteMediaForm.setState({ videoWorkflow: 'create', firstFrame: null })
    useImageGenerationStore.getState().reset()
    useVideoGenerationStore.getState().reset()
    useImageGenerationStore.setState({
      status: makeVideoLoadedStatus(),
      videoCapabilities: makeVideoCapabilities(),
    })
    fake = makeFakeDiffusion()
    seedServiceHub({ diffusion: fake })
    fake.subscribe(useVideoGenerationStore.getState().handleEvent)
  })

  it('resets the Mini size and unlocks its seed without removing the prompt', async () => {
    useVideoSetting.setState({ selectedRemote: MINI })
    useImageGenerationStore.setState({
      status: makeStatus({ magi2Mini: { imageToVideo: false } }),
    })
    useRemoteMediaForm.setState({ video: { size: '352x640' } })
    useVideoForm.setState({ prompt: 'A cat', seedText: '956' })
    render(<VideoPromptForm />)
    expect(screen.getByText('352 × 640')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('video-reset'))
    expect(screen.getByText('640 × 352')).toBeInTheDocument()
    expect(useVideoForm.getState()).toMatchObject({ prompt: 'A cat', seedText: '' })
    act(() => useVideoSetting.setState({ selectedRemote: null }))
  })

  it('keeps Generate disabled until there is a prompt, then submits the video request', async () => {
    render(<VideoPromptForm />)
    expect(screen.getByTestId('video-workflow-title')).toHaveTextContent('videos:workflow.textToVideo')
    expect(screen.getByTestId('image-generate')).toBeDisabled()

    await act(async () => {
      await userEvent.type(screen.getByLabelText('videos:form.prompt'), 'a cat')
    })
    expect(screen.getByTestId('image-generate')).toBeEnabled()
    expect(useVideoForm.getState().prompt).toBe('a cat')

    fake.generateVideo.mockImplementation(async () => ({ jobId: 'vjob-1' }))
    await act(async () => {
      await userEvent.click(screen.getByTestId('image-generate'))
    })
    expect(fake.generateVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: 'a cat',
        width: 768,
        height: 512,
        frames: 121,
        fps: 24,
        steps: 8,
        cfgScale: 1,
        workflow: 'create',
      })
    )
    expect(screen.getByTestId('image-stop')).toBeInTheDocument()
  })

  it('shows only text input on the local text-only engine', () => {
    render(<VideoPromptForm />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('videos:page.title')
    // The heading and the sidebar row say the same plural word, like Images.
    for (const [common, videos] of [[enCommon, enVideos], [ruCommon, ruVideos]] as const) {
      expect(videos.page.title).toBe('Videos')
      expect(common.video).toBe('Videos')
    }
    expect(screen.getByTestId('video-page-subtitle')).toHaveTextContent('videos:page.subtitle')
    expect(screen.queryByTestId('video-workflow-select')).not.toBeInTheDocument()
    expect(screen.queryByTestId('video-first-frame')).not.toBeInTheDocument()
    expect(screen.getByTestId('video-workflow-title')).toHaveTextContent('videos:workflow.textToVideo')
  })

  it('switches Mini inputs directly and loses image mode when the VAE goes away', async () => {
    useVideoSetting.setState({ selectedRemote: MINI })
    useImageGenerationStore.setState({
      status: makeStatus({ magi2Mini: { imageToVideo: true } }),
    })
    useVideoForm.setState({ prompt: 'A cat' })
    render(<VideoPromptForm />)
    const text = screen.getByTestId('video-workflow-option-create')
    const image = screen.getByTestId('video-workflow-option-image-to-video')
    expect(text).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(image)
    expect(image).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('video-first-frame')).toBeInTheDocument()
    expect(screen.getByTestId('image-generate')).toBeDisabled()
    await userEvent.click(text)
    expect(screen.queryByTestId('video-first-frame')).not.toBeInTheDocument()
    expect(screen.getByTestId('image-generate')).toBeEnabled()
    await userEvent.click(image)
    act(() => useImageGenerationStore.setState({
      status: makeStatus({ magi2Mini: { imageToVideo: false } }),
    }))
    expect(screen.queryByTestId('video-first-frame')).not.toBeInTheDocument()
    expect(screen.queryByTestId('video-workflow-option-image-to-video')).not.toBeInTheDocument()
    expect(screen.getByTestId('image-generate')).toBeEnabled()
  })

  it('submits on Ctrl+Enter', async () => {
    useVideoForm.setState({ prompt: 'a lighthouse' })
    fake.generateVideo.mockImplementation(async () => ({ jobId: 'vjob-1' }))
    render(<VideoPromptForm />)
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('videos:form.prompt'), {
        key: 'Enter',
        ctrlKey: true,
      })
    })
    expect(fake.generateVideo).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('image-stop')).toBeInTheDocument()
  })

  it('offers the family presets, the lattice durations and the fixed rate', async () => {
    useVideoForm.setState({ frames: 49 })
    render(<VideoPromptForm />)
    expect(screen.getByTestId('video-resolution')).toHaveTextContent('768 × 512')
    // The secondary readout on the right, as the Images Resolution pill has.
    expect(screen.getByTestId('video-resolution-megapixels')).toHaveTextContent(
      '0.4 MP'
    )
    expect(screen.getByTestId('video-duration')).toHaveTextContent('2.0s')
    expect(screen.getByTestId('video-duration-frames')).toHaveTextContent(
      '49 frames'
    )
    expect(screen.getByTestId('video-frame-rate')).toHaveTextContent('24 fps')

    await act(async () => {
      await userEvent.click(screen.getByTestId('video-resolution'))
    })
    const portrait = await screen.findByTestId('video-resolution-704x1216')
    expect(portrait).toHaveTextContent(
      '704 × 1216videos:form.portraitSuffix0.9 MP'
    )
    await act(async () => {
      await userEvent.click(portrait)
    })
    expect(useVideoForm.getState()).toMatchObject({ width: 704, height: 1216 })

    await act(async () => {
      await userEvent.click(screen.getByTestId('video-duration'))
    })
    const options = await screen.findAllByTestId(/^video-duration-\d+$/)
    expect(
      options.map((o) =>
        Array.from(o.querySelectorAll('span'), (part) => part.textContent)
      )
    ).toEqual([
      ['1.0s', '25 frames'],
      ['2.0s', '49 frames'],
      ['3.0s', '73 frames'],
      ['5.0s', '121 frames'],
    ])
    await act(async () => {
      await userEvent.click(screen.getByTestId('video-duration-121'))
    })
    expect(useVideoForm.getState().frames).toBe(121)
  })

  it('hides the negative prompt and guidance for LTX, and shows them for Wan', async () => {
    const { unmount } = render(<VideoPromptForm />)
    expect(screen.queryByText('videos:form.negativePrompt')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('videos:form.guidance')).not.toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'videos:form.steps' })).toBeInTheDocument()
    expect(screen.getByLabelText('images:form.seed')).toHaveAttribute('id', 'video-seed')
    unmount()

    useImageGenerationStore.setState({
      status: makeVideoLoadedStatus('wan2.2-ti2v-5b:q4_k_m', 'wan2.2-ti2v-5b'),
      videoCapabilities: makeWanCapabilities({ supportsGuidance: true }),
    })
    useVideoSetting.setState({ selectedArtifactId: 'wan2.2-ti2v-5b:q4_k_m' })
    render(<VideoPromptForm />)
    expect(screen.getByText('videos:form.negativePrompt')).toBeInTheDocument()
    // Another family: the draft took Wan's own numbers, cfg 5 among them.
    expect(screen.getByRole('spinbutton', { name: 'videos:form.guidance' })).toHaveValue(5)
    expect(
      screen.getByRole('spinbutton', { name: 'videos:form.distilledGuidance' })
    ).toBeInTheDocument()
    expect(useVideoForm.getState()).toMatchObject({
      recipeFamily: 'wan2.2-ti2v-5b',
      width: 1280,
      height: 704,
    })
  })

  it('resets the knobs to the model defaults but keeps the prompt', async () => {
    useVideoForm.setState({ prompt: 'kept', frames: 25, steps: 3, seedText: '9' })
    render(<VideoPromptForm />)
    // Reset sits in the settings heading, not in the page heading.
    const heading = screen.getByTestId('video-settings-heading')
    expect(heading).toHaveTextContent('common:settings')
    await act(async () => {
      await userEvent.click(
        within(heading).getByRole('button', { name: 'videos:form.reset' })
      )
    })
    expect(useVideoForm.getState()).toMatchObject({
      prompt: 'kept',
      frames: 121,
      steps: 8,
      seedText: '',
    })
  })

  it('says why Generate is unavailable when no video model is loaded', () => {
    useImageGenerationStore.setState({ status: makeStatus(), videoCapabilities: null })
    useVideoForm.setState({ prompt: 'a cat' })
    render(<VideoPromptForm />)
    expect(screen.getByTestId('image-generate')).toBeDisabled()
  })

  it('writes the Advanced load-time settings to the shared image settings and shows the video API card', async () => {
    render(<VideoPromptForm />)
    expect(screen.queryByTestId('image-api-settings-card')).toBeNull()
    await act(async () => {
      await userEvent.click(screen.getByTestId('video-advanced-toggle'))
    })
    expect(useVideoSetting.getState().advancedOpen).toBe(true)
    expect(useImageSetting.getState().advancedOpen).toBe(false)

    const card = screen.getByTestId('image-api-settings-card')
    expect(card).toHaveAttribute('data-resource', 'videos')
    expect(screen.getByText('settings:media.videoApiTitle')).toBeInTheDocument()
    expect(screen.queryByText('settings:media.apiTitle')).not.toBeInTheDocument()
    expect(screen.getByTestId('image-api-endpoint')).toHaveTextContent(/\/v1\/videos$/)

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'images:form.memory' }))
    })
    await act(async () => {
      await userEvent.click(await screen.findByText('images:form.memoryModel'))
    })
    expect(useImageSetting.getState().offloadOverride).toBe('model')

    await act(async () => {
      await userEvent.click(screen.getByRole('switch', { name: 'settings:media.keepLoaded' }))
    })
    expect(useImageSetting.getState().keepModelLoaded).toBe(true)
    expect(fake.configure).toHaveBeenCalled()
  })

  describe('the estimate', () => {
    it('reads a range of time when the clip fits', async () => {
      fake.estimateVideo.mockResolvedValue(makeVideoEstimate('fits'))
      render(<VideoPromptForm />)
      const line = await screen.findByTestId('video-estimate')
      expect(line).toHaveAttribute('data-verdict', 'fits')
      expect(line).toHaveTextContent('Takes ~4–7 min')
      expect(line).not.toHaveTextContent('videos:estimate.tight')
      expect(
        screen.queryByTestId('video-estimate-history')
      ).not.toBeInTheDocument()
      // The form's numbers go to the core, never the prompt.
      expect(fake.estimateVideo).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'estimate',
          width: 768,
          height: 512,
          frames: 121,
          steps: 8,
        })
      )
    })

    it('warns when memory is tight, and marks an estimate made from this machine’s clips', async () => {
      fake.estimateVideo.mockResolvedValue(
        makeVideoEstimate('tight', { basis: 'history' })
      )
      render(<VideoPromptForm />)
      const line = await screen.findByTestId('video-estimate')
      expect(line).toHaveAttribute('data-verdict', 'tight')
      expect(line).toHaveTextContent('Takes ~4–7 min')
      expect(line).toHaveTextContent('videos:estimate.tight')
      expect(screen.getByTestId('video-estimate-history')).toHaveTextContent(
        'videos:estimate.historyShort'
      )
    })

    it('leaves an exceeding clip to the confirmation: no warning under Generate', async () => {
      fake.estimateVideo.mockResolvedValue(makeVideoEstimate('exceeds'))
      render(<VideoPromptForm />)
      await vi.waitFor(() => expect(fake.estimateVideo).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByTestId('video-estimate')).not.toBeInTheDocument()
      expect(screen.queryByText(/Needs 27\.3 GB/)).not.toBeInTheDocument()
    })

    it('shows nothing when the core has no estimate, and Generate works as before', async () => {
      fake.estimateVideo.mockResolvedValue(null)
      useVideoForm.setState({ prompt: 'a cat' })
      render(<VideoPromptForm />)
      await vi.waitFor(() => expect(fake.estimateVideo).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByTestId('video-estimate')).not.toBeInTheDocument()
      await act(async () => {
        await userEvent.click(screen.getByTestId('image-generate'))
      })
      expect(fake.generateVideo).toHaveBeenCalledTimes(1)
      expect(
        screen.queryByTestId('video-exceeds-dialog')
      ).not.toBeInTheDocument()
    })

    it('asks before generating a clip that exceeds memory', async () => {
      fake.estimateVideo.mockResolvedValue(makeVideoEstimate('exceeds'))
      useVideoForm.setState({ prompt: 'a cat' })
      render(<VideoPromptForm />)
      await vi.waitFor(() => expect(fake.estimateVideo).toHaveBeenCalled())
      await act(async () => {})
      await act(async () => {
        await userEvent.click(screen.getByTestId('image-generate'))
      })
      const dialog = screen.getByTestId('video-exceeds-dialog')
      expect(dialog).toHaveTextContent('Needs 27.3 GB, 13.6 GB available')
      expect(dialog).toHaveTextContent('videos:estimate.exceedsAdvice')
      expect(fake.generateVideo).not.toHaveBeenCalled()
      await act(async () => {
        await userEvent.click(screen.getByText('videos:confirmExceeds.confirm'))
      })
      expect(fake.generateVideo).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: 'a cat', frames: 121 })
      )
    })
  })
})
