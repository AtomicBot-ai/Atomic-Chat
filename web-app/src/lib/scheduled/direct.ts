import type { UIMessage, UIMessageChunk } from 'ai'
import { piMessageTimestamp } from '@/lib/pi/protocol'

// Keep the fast path narrow. A positive creation request, one unambiguous
// cadence and a self-contained action are all required.
const createRu =
  /^(?:(?:можешь|можно|давай|пожалуйста)[, ]+)*(?:сдела(?:й|ть)|созда(?:й|ть)|настро(?:й|ить)|запланир(?:уй|овать))\s+(?:мне\s+)?(?:таску|задачу)(?:\s+по расписанию)?(?=[\s,:—-])/iu
const createEn =
  /^(?:(?:can you|could you|please)\s+)*(?:(?:create|set up|make)\s+(?:me\s+)?(?:an?\s+)?(?:scheduled\s+)?task|schedule\s+(?:an?\s+)?task)\b/iu
const external =
  /cron|launchd|systemd|schtasks|task scheduler|скрипт|планировщик|\bscript\b|[\n`]/iu
const qualified =
  /\b(?:starting|until|except|tomorrow|only|between|UTC|GMT|am|pm)\b|начиная|завтра|кроме|только|выходн|мск|по москв|(?:^|\s)(?:до|с)\s*\d/iu
const hourly =
  /(?:каждый час|каждые\s+(\d{1,3})\s+час(?:а|ов)?|ежечасно|\bhourly|\bevery\s+(?:(\d{1,3})\s+)?hours?)(?![\p{L}\d])/iu
const daily =
  /(?:каждый день|ежедневно|по будням|\bevery day|\bdaily|\bweekdays?)\s+(?:в|at)\s+([01]?\d|2[0-3]):([0-5]\d)(?![\p{L}\d])/iu

export function directRequest(text: string) {
  const request = text.trim()
  const ru = request.match(createRu)
  const prefix = ru ?? request.match(createEn)
  if (!prefix) return
  const rest = request.slice(prefix[0].length)
  if (external.test(rest) || qualified.test(rest)) return
  const hours = rest.match(hourly)
  const days = rest.match(daily)
  if (!!hours === !!days) return
  const body = rest
    .replace(hours ? hourly : daily, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s,:—-]*(?:(?:которая|чтобы|that|to)\s+)?[\s,:—-]*/iu, '')
    .replace(/[\s,?.!]+$/u, '')
  if (
    !body ||
    hourly.test(body) ||
    /\d:\d|\b(?:at|weekdays?|daily)\b|будн|кажд(?:ый|ую|ые)|(?:^|\s)в\s*\d/iu.test(
      body
    )
  )
    return
  const language = ru ? 'ru' : 'en'
  if (days) {
    const weekdays = /будням|weekday/iu.test(days[0])
    return {
      body,
      language,
      interval: 1,
      frequency: weekdays ? ('weekly' as const) : ('daily' as const),
      ...(weekdays && { weekdays: [1, 2, 3, 4, 5] }),
      time: days[1].padStart(2, '0') + ':' + days[2],
    }
  }
  const interval = Number(hours?.[1] ?? hours?.[2] ?? 1)
  if (interval)
    return { body, language, interval, frequency: 'hourly' as const }
}

export async function directSchedule(threadId: string, text: string) {
  const parsed = directRequest(text)
  if (!parsed) return
  const { body, language, ...schedule } = parsed
  const { scheduleRequest } = await import('./proposal')
  const { default: strings } =
    language === 'ru'
      ? await import('@/locales/ru/chat.json')
      : await import('@/locales/en/chat.json')
  const input = {
    action: 'create',
    ...schedule,
    title: body.slice(0, 80),
    prompt: strings.scheduled.stepPrompt.replace('{{task}}', () => body),
  }
  const output = await scheduleRequest(threadId, input)
  return { input, output, toolCallId: crypto.randomUUID() }
}

type Card = NonNullable<Awaited<ReturnType<typeof directSchedule>>>

// These turns belong to the desktop transcript. Pi only receives the work
// instructions once the user confirms the card and the task becomes due.
export function scheduleTurn(
  text: string,
  card: Card,
  createdAt: number
): UIMessage[] {
  const id = 'schedule-' + card.toolCallId
  return [
    {
      id: id + '-user',
      role: 'user',
      metadata: { createdAt },
      parts: [{ type: 'text', text }],
    },
    {
      id,
      role: 'assistant',
      metadata: { createdAt: createdAt + 1 },
      parts: [
        { type: 'tool-schedule_task', state: 'output-available', ...card },
      ],
    },
  ]
}

export function withScheduleTurns(
  messages: UIMessage[],
  previous: UIMessage[]
) {
  const local = previous.filter((m) => m.id.startsWith('schedule-'))
  if (!local.length) return messages
  return [...messages, ...local].sort(
    (a, b) => piMessageTimestamp(a) - piMessageTimestamp(b)
  )
}

export function scheduleStream({ input, output, toolCallId }: Card) {
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: 'start' })
      controller.enqueue({ type: 'start-step' })
      controller.enqueue({
        type: 'tool-input-available',
        toolName: 'schedule_task',
        toolCallId,
        input,
        providerExecuted: true,
      })
      controller.enqueue({
        type: 'tool-output-available',
        toolCallId,
        output,
        providerExecuted: true,
      })
      controller.enqueue({ type: 'finish-step' })
      controller.enqueue({ type: 'finish' })
      controller.close()
    },
  })
}
