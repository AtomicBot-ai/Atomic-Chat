import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installExternalLinkHandler } from './external-links'

describe('external links', () => {
  let opened: string[]
  // Clicks that got through to the opener plugin's window listener.
  let reachedPlugin: number
  let dispose: () => void
  const pluginListener = (event: MouseEvent) => {
    if (!event.defaultPrevented) reachedPlugin += 1
    event.preventDefault()
  }

  beforeEach(() => {
    opened = []
    reachedPlugin = 0
    window.addEventListener('click', pluginListener)
    dispose = installExternalLinkHandler((url) => opened.push(url))
  })
  afterEach(() => {
    dispose()
    window.removeEventListener('click', pluginListener)
  })

  it.each([
    'https://example.com/a?b=1#c',
    'http://127.0.0.1:1337/v1',
    'mailto:support@atomic.chat',
  ])('opens %s once, before the plugin can', (href) => {
    render(
      <a href={href} target="_blank">
        <b>Link</b>
      </a>
    )
    fireEvent.click(screen.getByText('Link'))
    expect(opened).toEqual([href])
    expect(reachedPlugin).toBe(0)
  })

  it('opens a link without a target on Ctrl or Shift click only', () => {
    render(<a href="https://example.com/">Link</a>)
    fireEvent.click(screen.getByText('Link'))
    expect(opened).toEqual([])
    fireEvent.click(screen.getByText('Link'), { ctrlKey: true })
    fireEvent.click(screen.getByText('Link'), { shiftKey: true })
    expect(opened).toEqual(['https://example.com/', 'https://example.com/'])
  })

  it.each(['file:///etc/passwd', 'tauri://localhost/settings', 'http://['])(
    'leaves %s alone',
    (href) => {
      render(
        <a href={href} target="_blank">
          Link
        </a>
      )
      fireEvent.click(screen.getByText('Link'))
      expect(opened).toEqual([])
      expect(reachedPlugin).toBe(1)
    }
  )

  it('respects a click the component already handled', () => {
    render(
      <a
        href="https://example.com/"
        target="_blank"
        onClick={(event) => event.preventDefault()}
      >
        Link
      </a>
    )
    fireEvent.click(screen.getByText('Link'))
    expect(opened).toEqual([])
  })
})
