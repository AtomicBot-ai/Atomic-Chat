import { ExternalLink } from '@/components/icons/lucide'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/react-i18next-compat'

export function HuggingFaceRepoLink({
  repo,
  label,
  compact = false,
}: {
  repo: string
  label?: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  return (
    <a
      href={`https://huggingface.co/${repo}`}
      title={repo}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={compact ? (label ?? t('hub:source.huggingFace')) : undefined}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs hover:bg-secondary',
        compact && 'hub-addon-repo-link'
      )}
    >
      <img
        src="/images/model-provider/huggingface.svg"
        alt=""
        className="size-4"
      />
      {!compact && (label ?? t('hub:source.huggingFace'))}
      {!compact && <ExternalLink size={12} aria-hidden="true" />}
    </a>
  )
}
