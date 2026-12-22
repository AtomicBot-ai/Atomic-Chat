export const sidebarDuration = 220
export const sidebarEase: [number, number, number, number] = [
  0.2, 0.72, 0.24, 1,
]

// The resizable panels commit their final widths once. Move the conversation
// from its previous centre without reflowing messages on every frame.
export function shiftConversation(chat: HTMLElement, delta: number) {
  if (!chat.animate) return
  const offset = parseFloat(getComputedStyle(chat).translate) || 0
  chat.animate(
    [{ translate: `${offset + delta}px 0` }, { translate: '0px 0' }],
    {
      duration: sidebarDuration,
      easing: `cubic-bezier(${sidebarEase.join(',')})`,
    }
  )
}
