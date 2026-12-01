import type { InitialMessageFile } from '@/hooks/useInitialMessage'

export type Delivery = 'steer' | 'follow_up'
export type QueuedPrompt = {
  id: string
  delivery: Delivery
  text: string
  files?: InitialMessageFile[]
  wireText?: string
  acknowledged: boolean
}

// Pi reports two FIFO lists of text, without IDs or images. A shrinking list
// consumes its head, even when consecutive prompts have identical text.
export function reconcileQueue(
  previous: QueuedPrompt[],
  steering: string[],
  followUp: string[]
) {
  const remaining = new Map<string, QueuedPrompt>()
  for (const delivery of ['steer', 'follow_up'] as const) {
    const texts = delivery === 'steer' ? steering : followUp
    const known = previous.filter((item) => item.delivery === delivery)
    const acknowledged = known.filter((item) => item.acknowledged)
    let offset = Math.max(0, acknowledged.length - texts.length)
    while (
      offset < acknowledged.length &&
      (acknowledged[offset].wireText ?? acknowledged[offset].text) !== texts[0]
    )
      offset++
    const candidates = [
      ...acknowledged.slice(offset),
      ...known.filter((item) => !item.acknowledged),
    ]
    for (const text of texts) {
      // A skill or input handler can expand the text before Pi queues it.
      // Submissions are serialized, so the first unsent item owns that echo.
      let match = candidates.findIndex(
        (item) => item.acknowledged && (item.wireText ?? item.text) === text
      )
      if (match < 0) match = candidates.findIndex((item) => !item.acknowledged)
      const item =
        match >= 0
          ? candidates.splice(match, 1)[0]
          : { id: crypto.randomUUID(), text, delivery }
      remaining.set(item.id, { ...item, wireText: text, acknowledged: true })
    }
    for (const item of candidates) {
      if (!item.acknowledged) remaining.set(item.id, item)
    }
  }
  const retained = previous.flatMap((item) => {
    const next = remaining.get(item.id)
    remaining.delete(item.id)
    return next ? [next] : []
  })
  return [...retained, ...remaining.values()]
}
