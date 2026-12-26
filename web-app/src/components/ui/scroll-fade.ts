// React 19 callback ref. Only soften an edge that actually hides more rows.
export function scrollFade(element: HTMLDivElement | null) {
  if (!element) return
  const update = () => {
    const { scrollTop, scrollHeight, clientHeight } = element
    element.toggleAttribute('data-fade-top', scrollTop > 1)
    element.toggleAttribute(
      'data-fade-bottom',
      scrollHeight - clientHeight - scrollTop > 1
    )
  }
  const size = new ResizeObserver(update)
  const watch = () => {
    size.disconnect()
    size.observe(element)
    for (const child of element.children) size.observe(child)
    update()
  }
  const children = new MutationObserver(watch)
  children.observe(element, { childList: true })
  watch()
  element.addEventListener('scroll', update, { passive: true })
  return () => {
    element.removeEventListener('scroll', update)
    size.disconnect()
    children.disconnect()
    element.removeAttribute('data-fade-top')
    element.removeAttribute('data-fade-bottom')
  }
}
