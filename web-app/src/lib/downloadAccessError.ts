import { openGeneralSettings } from '@/services/models/downloadPreflight'
import { toast } from 'sonner'

/** Both the pull rejection and the transfer event can report the same refusal. */
export function showForbiddenDownload(
  id: string,
  error: unknown,
  t: (key: string) => string
): boolean {
  const message = error instanceof Error ? error.message : String(error)
  const status = message.match(/\bHTTP (?:status )?(401|403)\b/i)?.[1]
  if (!status) return false
  const gated =
    /\b(?:GatedRepo|gated (?:repo(?:sitory)?|model)|access to model [^\n]+ is restricted)\b/i.test(
      message
    )
  if (status === '401' && !gated) return false
  toast.error(t('hub:downloadFailed'), {
    id: `download-forbidden-${id}`,
    ...(status === '401' && {
      action: {
        label: t('settings:shortcuts.goToSettings'),
        onClick: openGeneralSettings,
      },
    }),
    description: t(gated ? 'hub:downloadGated' : 'hub:downloadForbidden'),
  })
  return true
}
