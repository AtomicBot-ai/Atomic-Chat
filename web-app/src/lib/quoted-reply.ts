export type QuotedReply = { text: string; messageId: string }

export function composeQuotedReply(
  question: string,
  quote?: QuotedReply | null
): string {
  if (!quote?.text.trim()) return question
  return `${quote.text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n${question}`
}

/** Never hide user text if an edit no longer matches the saved quote. */
export function readQuotedReply(
  text: string,
  metadata: unknown
): { quote: QuotedReply; question: string } | undefined {
  const quote = (metadata as { quoted_reply?: QuotedReply } | undefined)
    ?.quoted_reply
  if (
    !quote ||
    typeof quote.text !== 'string' ||
    typeof quote.messageId !== 'string' ||
    !quote.text.trim()
  )
    return
  const prefix = composeQuotedReply('', quote)
  if (!text.startsWith(prefix)) return
  return { quote, question: text.slice(prefix.length) }
}
