import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import ProjectFiles from '../ProjectFiles'
import { useTauriDragDrop } from '../chatInput/useTauriDragDrop'
import { useProjectUploads } from '@/stores/project-upload-store'

const openDialog = vi.fn()
const ingest = vi.fn()
const listen = vi.fn()
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ listen }),
}))
vi.mock('@/lib/platform/utils', () => ({ isPlatformTauri: () => true }))

vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    dialog: () => ({ open: openDialog }),
    uploads: () => ({ ingestFileAttachmentForProject: ingest }),
  }),
}))

vi.mock('@/hooks/useAttachments', () => ({
  useAttachments: (selector: (s: { enabled: boolean; maxFileSizeMB: number }) => unknown) =>
    selector({ enabled: true, maxFileSizeMB: 100 }),
}))

vi.mock('@/lib/extension', () => ({
  ExtensionManager: {
    getInstance: () => ({
      // No indexed files yet, so the duplicate filter has nothing to match on —
      // the in-flight guard is the only thing that can stop a second ingest.
      get: () => ({ listAttachmentsForProject: vi.fn().mockResolvedValue([]) }),
    }),
  },
}))

vi.mock('@janhq/core', () => ({
  ExtensionTypeEnum: { VectorDB: 'vectorDB' },
  fs: { fileStat: vi.fn().mockResolvedValue({ isDirectory: false, size: 10 }) },
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

/**
 * ATO — #289: only the Upload *button* was gated by `uploading`. The large
 * dashed drop area next to it was not, and the duplicate filter only knew
 * about files that were already indexed — so a second click during an ingest
 * started a concurrent one. Both derive the same download task id for the
 * embedding model, so the second cancelled the first, and with an unreachable
 * host in the way the pair never converged.
 */
describe('ProjectFiles re-entry while an upload is in flight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listen.mockResolvedValue(vi.fn())
    // In-flight uploads outlive the component; a never-settling ingest from
    // the previous test would otherwise still be running.
    useProjectUploads.setState({ inFlight: {}, revision: {} })
    openDialog.mockResolvedValue(['/tmp/notes.md'])
    // Never settles: models the embedding-model download grinding through its
    // retry ladders.
    ingest.mockReturnValue(new Promise(() => {}))
  })

  it('indexes one Windows path once and keeps its native spelling', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('IS_WINDOWS', true)
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const path = 'C:\\Work\\Notes.md'
    openDialog.mockResolvedValue([
      path,
      'c:/work/notes.md',
      '\\\\?\\C:\\Work\\NOTES.md',
    ])
    ingest.mockResolvedValue({ id: 'doc' })
    render(<ProjectFiles projectId="p1" lng="en" />)
    await userEvent
      .setup()
      .click(await screen.findByText('common:projects.filesDescription'))
    await waitFor(() => expect(useProjectUploads.getState().revision.p1).toBe(1))
    expect(ingest).toHaveBeenCalledOnce()
    expect(ingest).toHaveBeenCalledWith('p1', expect.objectContaining({ path }))
  })

  it('routes native drops over project files separately from chat at 150% scaling', async ({
    onTestFinished,
  }) => {
    const composer = vi.fn()
    function Project() {
      useTauriDragDrop({
        enabled: true,
        onDragOver: vi.fn(),
        onDragLeave: vi.fn(),
        onDrop: composer,
      })
      return <ProjectFiles projectId="p1" lng="en" />
    }
    render(<Project />)
    const zone = await screen.findByText('common:projects.filesDescription')
    const hit = vi.fn().mockReturnValue(zone)
    const original = Object.getOwnPropertyDescriptor(
      document,
      'elementFromPoint'
    )
    vi.stubGlobal('devicePixelRatio', 1.5)
    Object.defineProperty(document, 'elementFromPoint', {
      value: hit,
      configurable: true,
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
      if (original)
        Object.defineProperty(document, 'elementFromPoint', original)
      else Reflect.deleteProperty(document, 'elementFromPoint')
    })
    const drop = () =>
      act(async () => {
        for (const [event, callback] of listen.mock.calls)
          if (event === 'tauri://drag-drop')
            callback({
              payload: {
                paths: ['C:\\Work\\Notes.md'],
                position: { x: 150, y: 75 },
              },
            })
      })
    await drop()
    expect(useProjectUploads.getState().inFlight.p1).toEqual(['C:\\Work\\Notes.md'])
    expect(hit).toHaveBeenCalledWith(100, 50)
    expect(composer).not.toHaveBeenCalled()
    expect(ingest).toHaveBeenCalledOnce()
    hit.mockReturnValue(document.body)
    await drop()
    expect(composer).toHaveBeenCalledOnce()
    expect(ingest).toHaveBeenCalledOnce()
  })

  it('shares one open picker between the keyboard dropzone and Upload', async () => {
    const user = userEvent.setup()
    let choose!: (paths: string[]) => void
    openDialog.mockImplementationOnce(
      () => new Promise((resolve) => { choose = resolve })
    )
    render(<ProjectFiles projectId="p1" lng="en" />)

    const zone = await screen.findByRole('button', {
      name: 'common:projects.filesDescription',
    })
    zone.focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: 'common:projects.upload' }))
    expect(openDialog).toHaveBeenCalledTimes(1)
    expect(ingest).not.toHaveBeenCalled()
    choose(['/tmp/notes.md'])
    expect(
      await screen.findByRole('button', { name: 'common:projects.uploading' })
    ).toBeDisabled()
    expect(zone).toBeDisabled()
  })

  it('ignores a second dropzone click while the first ingest is running', async () => {
    const user = userEvent.setup()
    render(<ProjectFiles projectId="p1" lng="en" />)

    const dropzone = await screen.findByText('common:projects.filesDescription')

    await user.click(dropzone)
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1))

    // The dropzone is still on screen (now showing the indexing hint); clicking
    // it again must not start a second run.
    await user.click(
      screen.getByText('common:projects.uploadingHint').parentElement!
    )
    await user.click(screen.getByText('common:projects.uploading'))

    expect(openDialog).toHaveBeenCalledTimes(1)
    expect(ingest).toHaveBeenCalledTimes(1)

    // The one ingest that did run is the picked file, for this project.
    const [ingestedProjectId, ingestedAttachment] = ingest.mock.calls[0]
    expect(ingestedProjectId).toBe('p1')
    expect(ingestedAttachment).toEqual({
      name: 'notes.md',
      path: '/tmp/notes.md',
      fileType: 'md',
      size: 10,
      type: 'document',
    })

    // The re-clicks left the component in the single in-flight state: the
    // dropzone still shows the indexing hint and stays disabled, and the
    // Upload button still reads "uploading" and cannot be pressed.
    expect(
      screen.getByText('common:projects.uploadingHint').parentElement
    ).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByRole('button', { name: 'common:projects.uploading' })
    ).toBeDisabled()
    expect(
      screen.queryByText('common:projects.filesDescription')
    ).not.toBeInTheDocument()
  })

  it('marks the dropzone as disabled so the state is visible, not just inert', async () => {
    const user = userEvent.setup()
    render(<ProjectFiles projectId="p1" lng="en" />)

    const dropzone = await screen.findByText('common:projects.filesDescription')
    expect(dropzone.parentElement).toHaveAttribute('aria-disabled', 'false')

    await user.click(dropzone)

    await waitFor(() =>
      expect(
        screen.getByText('common:projects.uploadingHint').parentElement
      ).toHaveAttribute('aria-disabled', 'true')
    )
  })
})
