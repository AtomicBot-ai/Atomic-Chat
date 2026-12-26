import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentWorkspacePreview } from './AgentWorkspacePreview'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { seedServiceHub } from '@/test/service-hub'
import { statAgentWorkspaceFile, readAgentWorkspaceText } from '@/services/agent/tauri'

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
}))

vi.mock('@/services/agent/tauri', () => ({
  statAgentWorkspaceFile: vi.fn(
    async ({ relativePath }: { relativePath: string }) => ({
      absolutePath: `/workspace/${relativePath}`,
    })
  ),
  readAgentWorkspaceText: vi.fn(async () => ({
    path: 'example',
    content: 'hello',
    truncated: false,
  })),
}))

vi.mock('./HtmlArtifact', () => ({
  HtmlArtifact: () => <div>Artifact</div>,
}))

// The audio preview renders a Radix slider, which measures its thumb.
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function openFile(relativePath: string) {
  useWorkspacePreviewStore.getState().openFile({
    rootId: 'primary',
    rootPath: '/workspace',
    relativePath,
  })
}

describe('AgentWorkspacePreview', () => {
  const writeText = vi.fn(async (_text: string) => {})
  beforeAll(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    global.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver
    // jsdom has no media pipeline; AudioPlayer calls load() on mount.
    HTMLMediaElement.prototype.load = vi.fn()
  })

  beforeEach(() => {
    writeText.mockClear()
    seedServiceHub()
    useWorkspacePreviewStore.getState().reset()
  })

  it('reloads a changed file on request and clears stale content after removal', async () => {
    const stat = vi.mocked(statAgentWorkspaceFile)
    const file = { path: 'report.txt', absolutePath: '/workspace/report.txt', extension: 'txt', size: 5 }
    stat.mockResolvedValueOnce({ ...file, modifiedMs: 1 })
    openFile(file.path)
    render(<AgentWorkspacePreview showFileActions />)
    expect(await screen.findByText('hello')).toBeVisible()
    stat.mockResolvedValueOnce({ ...file, modifiedMs: 2 })
    fireEvent.focus(window)
    expect(await screen.findByText('chat:pi.fileChanged')).toBeVisible()
    expect(screen.getByText('hello')).toBeVisible()
    vi.mocked(readAgentWorkspaceText).mockResolvedValueOnce({path:file.path,content:'fresh',truncated:false})
    fireEvent.click(screen.getByRole('button',{name:'chat:pi.reloadFile'}))
    expect(await screen.findByText('fresh')).toBeVisible()
    stat.mockRejectedValueOnce(new Error('missing'))
    fireEvent.focus(window)
    expect(await screen.findByText('chat:pi.fileUnavailable')).toBeVisible()
    expect(screen.queryByText('fresh')).toBeNull()
  })

  it('renders Markdown and copies its exact source from the preview', async () => {
    const content = '# Plan\n\n- item\n'
    vi.mocked(readAgentWorkspaceText).mockResolvedValueOnce({
      path: 'docs/Plan.MARKDOWN',
      content,
      truncated: false,
    })
    openFile('docs/Plan.MARKDOWN')
    render(<AgentWorkspacePreview />)
    expect(
      await screen.findByRole('heading', { name: 'Plan' })
    ).toBeInTheDocument()
    expect(readAgentWorkspaceText).toHaveBeenCalledWith({
      rootId: 'primary',
      rootPath: '/workspace',
      relativePath: 'docs/Plan.MARKDOWN',
    })
    fireEvent.click(screen.getByRole('button', { name: 'common:copy' }))
    expect(writeText).toHaveBeenCalledWith(content)
    fireEvent.click(
      screen.getByRole('button', { name: 'chat:workspacePreview.code' })
    )
    expect(document.querySelector('pre')?.textContent).toBe(content)
    fireEvent.click(screen.getByRole('button', { name: 'common:preview' }))
    expect(
      await screen.findByRole('heading', { name: 'Plan' })
    ).toBeInTheDocument()
  })

  it('opens HTM files with the chat HTML viewer', async () => {
    openFile('demo.HTM')
    render(<AgentWorkspacePreview />)
    expect(await screen.findByText('Artifact')).toBeInTheDocument()
  })

  it('copies JSON with its original spacing and trailing newline', async () => {
    const content = '{\n  "item": 1\n}\n'
    vi.mocked(readAgentWorkspaceText).mockResolvedValueOnce({
      path: 'data.json',
      content,
      truncated: false,
    })
    openFile('data.json')
    render(<AgentWorkspacePreview />)
    const copy = await screen.findByRole('button', { name: 'common:copy' })
    expect(document.querySelector('details')).toHaveTextContent('item')
    fireEvent.click(
      screen.getByRole('button', { name: 'chat:workspacePreview.code' })
    )
    expect(document.querySelector('pre')?.textContent).toBe(content)
    fireEvent.click(copy)
    expect(writeText).toHaveBeenCalledWith(content)
  })

  it('plays a video file inline', async () => {
    openFile('clip.mp4')
    const { container } = render(<AgentWorkspacePreview />)

    await waitFor(() => {
      const video = container.querySelector('video')
      expect(video).not.toBeNull()
      expect(video).toHaveAttribute(
        'src',
        'asset://localhost//workspace/clip.mp4'
      )
      expect(video).toHaveAttribute('controls')
    })
  })

  it('plays an audio file inline', async () => {
    openFile('voice.mp3')
    const { container } = render(<AgentWorkspacePreview />)

    await waitFor(() => {
      const audio = container.querySelector('audio')
      expect(audio).not.toBeNull()
      expect(audio).toHaveAttribute(
        'src',
        'asset://localhost//workspace/voice.mp3'
      )
    })
  })

  it('still refuses formats the webview cannot decode', async () => {
    openFile('capture.mkv')
    render(<AgentWorkspacePreview />)

    expect(
      await screen.findByText('chat:attachmentPreview.unsupported')
    ).toBeInTheDocument()
  })
})
