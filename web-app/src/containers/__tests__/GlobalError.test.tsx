import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import GlobalError from '../GlobalError'

describe('GlobalError', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.classList.remove('loaded')
  })

  it('clears the startup overlay even if the root route never mounts', () => {
    const loader = document.createElement('div')
    loader.id = 'initial-loader'
    document.body.append(loader)
    render(<GlobalError error={new Error('Startup failed')} />)
    expect(loader.isConnected).toBe(false)
    expect(document.body).toHaveClass('loaded')
  })

  it('reloads the page on request', () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    render(<GlobalError error="Offline" />)
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('shows the recovery action first and focuses it', () => {
    render(<GlobalError error={new Error('Test error message')} />)

    expect(
      screen.getByRole('alert', { name: "Couldn't open this page" })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload page' })).toHaveFocus()
    const support = screen.getByRole('link', { name: 'Contact support' })
    expect(support).toHaveAttribute('target', '_blank')
    expect(support).toHaveAttribute('rel', 'noopener noreferrer')
    expect(support).toHaveAttribute(
      'href',
      'https://discord.com/invite/8wGSsvmg4V'
    )
  })

  it('keeps the full stack in a collapsed disclosure', () => {
    const error = new Error('Test error')
    error.stack = 'a'.repeat(300)
    render(<GlobalError error={error} />)

    const summary = screen.getByText('Details')
    const details = summary.closest('details')
    expect(details?.open).toBe(false)
    expect(screen.getByText(error.stack)).not.toBeVisible()
    fireEvent.click(summary)
    expect(details?.open).toBe(true)
    expect(screen.getByText(error.stack)).toBeVisible()
  })

  it('preserves and logs non-Error values', () => {
    const error = 'String error message'

    render(<GlobalError error={error} />)

    expect(screen.getByText(error)).not.toBeVisible()
    expect(console.error).toHaveBeenCalledWith('Error in root route:', error)
  })
})
