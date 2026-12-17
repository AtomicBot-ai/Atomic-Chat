import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { sparkProfiles } from '@/lib/rtx-spark-profiles'
import { SparkSettings } from '../SparkSettings'

const mocks = vi.hoisted(() => ({
  getProviderByName: vi.fn(),
  updateProvider: vi.fn(),
  restart: vi.fn(),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: { getState: () => mocks },
}))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    models: () => ({ getActiveModels: async () => [sparkProfiles[1].id] }),
  }),
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/utils/restartLocalModel', () => ({
  restartLocalModel: mocks.restart,
}))

describe('SparkSettings', () => {
  it('changes and resets only the active model, leaving the other profile intact', async () => {
    const profile = sparkProfiles[1]
    const model = { id: profile.id, rtxSparkRecipe: profile.recipe } as Model
    const other = { id: 'old', settings: { temperature: 0 } }
    const provider = { models: [model, other] }
    mocks.getProviderByName.mockReturnValue(provider)
    mocks.updateProvider.mockImplementation((_, patch) =>
      Object.assign(provider, patch)
    )
    render(<SparkSettings profile={profile} model={model} />)
    const ctx = screen.getByLabelText('assistants:contextSize')
    const temp = screen.getByLabelText('chat:runSettings.temperature')
    expect(ctx).toHaveValue(138240)
    expect(temp).toHaveValue(1)
    fireEvent.change(ctx, { target: { value: '8192' } })
    fireEvent.change(temp, { target: { value: '0.3' } })
    fireEvent.click(screen.getByText('common:save'))
    await waitFor(() => expect(mocks.restart).toHaveBeenCalledTimes(1))
    expect(provider.models).toEqual([
      { ...model, sparkOverrides: { '--ctx-size': '8192', '--temp': '0.3' } },
      other,
    ])
    fireEvent.click(screen.getByText('common:reset'))
    await waitFor(() => expect(mocks.restart).toHaveBeenCalledTimes(2))
    expect(provider.models).toEqual([{ ...model, sparkOverrides: {} }, other])
    expect(ctx).toHaveValue(138240)
    expect(temp).toHaveValue(1)
  })
})
