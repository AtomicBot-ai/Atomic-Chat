const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:']

/**
 * Open external links with `open` before the opener plugin's own window
 * listener sees them. Takes the same clicks that listener does; everything
 * else keeps its existing handling.
 */
export function installExternalLinkHandler(
  open: (url: string) => void
): () => void {
  const handleClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey
    )
      return

    const anchor = event
      .composedPath()
      .find(
        (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement
      )
    if (!anchor?.href) return
    if (anchor.target !== '_blank' && !event.ctrlKey && !event.shiftKey) return

    let url: URL
    try {
      url = new URL(anchor.href)
    } catch {
      // Model-written messages can contain malformed links.
      return
    }
    if (!EXTERNAL_PROTOCOLS.includes(url.protocol)) return

    event.preventDefault()
    open(url.href)
  }

  document.addEventListener('click', handleClick)
  return () => document.removeEventListener('click', handleClick)
}
