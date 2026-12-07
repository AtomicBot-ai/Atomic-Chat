import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import ProvidersAvatar from '@/containers/ProvidersAvatar'
import { setTheme } from '@/test/layout'

it('loads the Strata mark and follows the selected app theme', async () => {
  render(
    <ProvidersAvatar provider={{ provider: 'strata' } as ProviderObject} />
  )
  const mark = screen.getByRole<HTMLImageElement>('img', {
    name: 'strata - Logo',
  })
  await mark.decode()
  expect(mark.naturalWidth).toBe(32)
  for (const theme of ['dark', 'light'] as const) {
    setTheme(theme)
    expect(getComputedStyle(mark).colorScheme).toBe(theme)
  }
})
