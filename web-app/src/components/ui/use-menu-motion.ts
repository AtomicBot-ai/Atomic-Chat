import * as React from 'react'

/** CSS transitions retarget from the current frame; Radix owns exit presence. */
export function useMenuMotion(
  forwardedRef: React.Ref<HTMLDivElement> | undefined
) {
  const [node, setNode] = React.useState<HTMLDivElement | null>(null)
  const ref = React.useCallback(
    (element: HTMLDivElement | null) => {
      setNode(element)
      if (typeof forwardedRef === 'function') forwardedRef(element)
      else if (forwardedRef) forwardedRef.current = element
    },
    [forwardedRef]
  )
  React.useLayoutEffect(() => {
    if (!node) return
    const surface = node
    const wrapper = surface.closest<HTMLElement>(
      '[data-radix-popper-content-wrapper]'
    )
    // Radix measures the hidden surface before setting the final transform.
    // Reveal it at placement, without delaying another paint (or two).
    const observer = new MutationObserver(start)
    function start() {
      if (wrapper?.style.transform.includes('-200%')) return
      observer.disconnect()
      surface.dataset.menuReady = 'true'
    }
    if (wrapper)
      observer.observe(wrapper, {
        attributes: true,
        attributeFilter: ['style'],
      })
    start()
    return () => observer.disconnect()
  }, [node])
  return ref
}
