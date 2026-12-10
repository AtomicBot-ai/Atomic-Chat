import { toast } from 'sonner'

/** Both the pull rejection and the transfer event can report the same refusal. */
export function showForbiddenDownload(
  id: string,
  error: unknown,
  t: (key: string) => string
): boolean {
  const message = error instanceof Error ? error.message : String(error)
  if (!/\bHTTP (?:status )?403\b/i.test(message)) return false
  const gated =
    /\b(?:GatedRepo|gated (?:repo(?:sitory)?|model)|access to model [^\n]+ is restricted)\b/i.test(
      message
    )
  toast.error(t('hub:downloadFailed'), {
    id: `download-forbidden-${id}`,
    description: t(gated ? 'hub:downloadGated' : 'hub:downloadForbidden'),
  })
  return true
}
