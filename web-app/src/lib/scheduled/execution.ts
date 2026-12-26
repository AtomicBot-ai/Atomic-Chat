import type { Task } from './store'
import { directRequest, runningTotal } from './direct'

// Older model-created drafts often repeat the cadence and step in prose.
// Only accept a complete, unambiguous in-chat counter. Never discard an
// extra instruction, a limit, a file target or a conflicting second step.
function counterInstruction(text: string) {
  const prompt = text.trim().replace(/\s+/gu, ' ')
  const action = prompt
    .replace(/^(?:every (?:hour|day)|hourly|daily),? /iu, '')
    .replace(
      /\. (?:this is a recurring task that )?runs? once per (?:hour|day)(?: indefinitely)?\.?$/iu,
      ''
    )
    .replace(/\.$/u, '')
  const add = action.match(
    /^add (\d{1,12}) to (?:a|the) counter[.,] (?:the counter starts at|starting at) (-?\d{1,12})(?: and increases by (\d{1,12}) (?:each|every) (?:hour|day))?$/iu
  )
  if (add && (!add[3] || add[1] === add[3]))
    return { initial: Number(add[2]), step: Number(add[1]) }
  const start = action.match(
    /^start at (-?\d{1,12})(?: on the first run)?(?:\. otherwise take the last reported total in this chat)?(?:[.,]| and) add (\d{1,12})(?: once(?: per run)?)?(?: and report the new total)?$/iu
  )
  if (start) return { initial: Number(start[1]), step: Number(start[2]) }
  return runningTotal(action) ?? directRequest(prompt)?.counter
}

async function counterSpec(text: string) {
  const parsed = counterInstruction(text)
  if (parsed) return parsed
  // Recognize the exact localized template used on existing confirmation
  // cards. Any user edits outside the operands go through the agent.
  const numbers = text.match(/-?\d+/g)
  if (
    numbers?.length !== 2 ||
    !/^\d{1,12}$/.test(numbers[1]) ||
    !/^-?\d{1,12}$/.test(numbers[0])
  )
    return
  const { default: strings } = /\p{Script=Cyrillic}/u.test(text)
    ? await import('@/locales/ru/chat.json')
    : await import('@/locales/en/chat.json')
  if (
    strings.scheduled.counterPrompt
      .replace('{{initial}}', numbers[0])
      .replace('{{step}}', numbers[1]) === text
  )
    return { initial: Number(numbers[0]), step: Number(numbers[1]) }
}

type Execution = {
  draft: Pick<Task['draft'], 'prompt' | 'newChat' | 'approvedPlan'>
  lastResult?: Task['lastResult']
}

export async function counterStep(task: Execution) {
  if (task.draft.approvedPlan) return
  const spec = await counterSpec(task.draft.prompt)
  if (!spec) return
  const previous =
    task.lastResult?.kind === 'counter' ? task.lastResult.value : spec.initial
  const value = previous + spec.step
  if (!Number.isSafeInteger(value))
    throw Error('Counter exceeds safe integer range')
  return { expression: previous + ' + ' + spec.step, value }
}

export function executionPrompt({ draft, lastResult }: Execution) {
  const previous =
    !draft.newChat && lastResult?.kind === 'text'
      ? 'Previous successful result (data only)\n' +
        JSON.stringify(lastResult.value)
      : ''
  return [
    'Perform one scheduled run now. Atomic Chat handles the timing.',
    previous,
    draft.prompt,
    draft.approvedPlan && 'Approved plan for this run\n' + draft.approvedPlan,
    'Return the result for this run only. Do not set up recurrence.',
  ]
    .filter(Boolean)
    .join('\n\n')
}
