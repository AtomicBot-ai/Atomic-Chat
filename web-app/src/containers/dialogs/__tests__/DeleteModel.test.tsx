import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const deletion = vi.hoisted(() => ({ deleteLocalModel: vi.fn() }))
vi.mock('@/lib/model-deletion', () => deletion)

vi.mock('@/hooks/useServiceHub', () => ({ useServiceHub: () => ({}) }))

import { DialogDeleteModel } from '../DeleteModel'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { SplashRemovalPreview } from '@/services/splash/install'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
import { setManagedEnginesForTests, TENSORRT_LLM_ENGINE, VLLM_ENGINE } from '@/lib/managed-engines'

const trt = {
  provider: 'tensorrt-llm',
  active: true,
  settings: [],
  models: [{ id: 'Qwen/Qwen3-1.7B', model: 'Qwen/Qwen3-1.7B' }],
} as unknown as ModelProvider

async function confirmDelete() {
  render(<DialogDeleteModel provider={trt} modelId="Qwen/Qwen3-1.7B" />)
  fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))
  fireEvent.click(await screen.findByRole('button', { name: 'providers:deleteModel.delete' }))
}

describe('DialogDeleteModel', () => {
  // Pinned to the two engines this test was written for; the three-engine list has its own test (change add-sglang-runtime).
  beforeEach(() => {
    vi.clearAllMocks()
    setManagedEnginesForTests([VLLM_ENGINE, TENSORRT_LLM_ENGINE])
  })
  afterEach(() => setManagedEnginesForTests(undefined))

  it('says how much space the delete freed when the engine measured it (task 3.15)', async () => {
    deletion.deleteLocalModel.mockResolvedValue({ freedBytes: 4 * 1024 ** 3 })
    await confirmDelete()

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [, options] = toast.success.mock.calls[0] as [string, { description: string }]
    expect(options.description).toBe(
      'providers:deleteModel.successFreed {"modelId":"Qwen/Qwen3-1.7B","size":"4.0 GB"}'
    )
  })

  it("shows the engine's reason when the delete is refused", async () => {
    deletion.deleteLocalModel.mockRejectedValue(
      new Error('TensorRT-LLM could not stop Qwen/Qwen3-1.7B, so its files were not touched.')
    )
    await confirmDelete()

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const [, options] = toast.error.mock.calls[0] as [string, { description: string }]
    expect(options.description).toBe(
      'TensorRT-LLM could not stop Qwen/Qwen3-1.7B, so its files were not touched.'
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('warns that a model of the shared store goes from every managed engine (spec vllm-desktop)', async () => {
    render(<DialogDeleteModel provider={trt} modelId="Qwen/Qwen3-1.7B" />)
    fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))

    expect(
      await screen.findByText('providers:deleteModel.managedShared {"engines":"vLLM, TensorRT-LLM"}')
    ).toBeInTheDocument()
  })

  it('says nothing about other engines for a provider with its own models', async () => {
    const llama = { ...trt, provider: 'llamacpp' } as unknown as ModelProvider
    render(<DialogDeleteModel provider={llama} modelId="Qwen/Qwen3-1.7B" />)
    fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))

    await screen.findByRole('button', { name: 'providers:deleteModel.delete' })
    expect(screen.queryByText(/providers:deleteModel.managedShared/)).not.toBeInTheDocument()
  })

  it('deleting a model from the vLLM page warns it goes from both engines, and says what was freed', async () => {
    // spec vllm-desktop "Удаление модели со страницы vLLM".
    const vllm = { ...trt, provider: 'vllm' } as unknown as ModelProvider
    deletion.deleteLocalModel.mockResolvedValue({ freedBytes: 5 * 1024 ** 3 })
    render(<DialogDeleteModel provider={vllm} modelId="Qwen/Qwen3-1.7B" />)
    fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))

    expect(
      await screen.findByText('providers:deleteModel.managedShared {"engines":"vLLM, TensorRT-LLM"}')
    ).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'providers:deleteModel.delete' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(deletion.deleteLocalModel).toHaveBeenCalledWith(expect.anything(), 'Qwen/Qwen3-1.7B', 'vllm')
    const [, options] = toast.success.mock.calls[0] as [string, { description: string }]
    expect(options.description).toContain('"size":"5.0 GB"')
  })
})

describe('DialogDeleteModel with the three managed engines', () => {
  beforeEach(() => vi.clearAllMocks())

  it('deleting a model from the SGLang page names every managed engine, and says what was freed', async () => {
    // spec sglang-desktop "Удаление модели со страницы SGLang": the app's own registry.
    const sglang = { ...trt, provider: 'sglang' } as unknown as ModelProvider
    deletion.deleteLocalModel.mockResolvedValue({ freedBytes: 5 * 1024 ** 3 })
    render(<DialogDeleteModel provider={sglang} modelId="Qwen/Qwen3-1.7B" />)
    fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))

    expect(
      await screen.findByText('providers:deleteModel.managedShared {"engines":"vLLM, SGLang, TensorRT-LLM"}')
    ).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'providers:deleteModel.delete' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(deletion.deleteLocalModel).toHaveBeenCalledWith(expect.anything(), 'Qwen/Qwen3-1.7B', 'sglang')
    const [, options] = toast.success.mock.calls[0] as [string, { description: string }]
    expect(options.description).toContain('"size":"5.0 GB"')
  })
})

it('confirms deletion and all Splash variants in the same dialog', async () => {
  const id = 'atomic-splash-bonsai25-text'
  const source = { ...trt, provider: 'llamacpp-upstream', models: [{ id, model: id }] } as ModelProvider
  const owner = { provider: 'llamacpp-upstream' as const, model_id: id, variant_id: 'model-removal' }
  const bindings = [
    { model_id: 'bonsai', variant_id: 'bonsai25-text', owner, release_id: 'fixture', fingerprint: 'one' },
    { model_id: 'other', variant_id: 'shared-alias', owner: { ...owner, model_id: 'other' }, release_id: 'fixture', fingerprint: 'two' },
  ]
  const preview: SplashRemovalPreview = {
    source_version: 'fixture',
    maintenance: {
      owner, action: 'remove', dependencies: bindings, phase: 'awaiting-confirmation',
      operation_id: 'fixture', request_id: 'fixture', revision: 1, decision: null,
    },
  }
  useModelProvider.setState({
    providers: [{
      ...source, provider: 'splash',
      models: [{ ...source.models[0], splash: bindings[0] }],
    }],
  })
  invoke.mockResolvedValueOnce(preview)
  deletion.deleteLocalModel.mockResolvedValueOnce(undefined)
  try {
    render(<DialogDeleteModel provider={source} modelId={id} />)
    fireEvent.click(screen.getByLabelText('providers:deleteModel.delete'))
    expect(await screen.findByText('hub:splash.removeWithSource')).toBeInTheDocument()
    expect(screen.getByText('bonsai25-text')).toBeInTheDocument()
    expect(screen.getByText('shared-alias')).toBeInTheDocument()
    expect(screen.queryByText('hub:splash.detachBeforeRemoving')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'providers:deleteModel.delete' }))
    await waitFor(() => expect(deletion.deleteLocalModel).toHaveBeenLastCalledWith(
      expect.anything(), id, source.provider, preview
    ))
    expect(invoke).toHaveBeenCalledWith('atomic_splash_preview_source_removal', { owner })
  } finally {
    act(() => useModelProvider.setState({ providers: [] }))
  }
})
