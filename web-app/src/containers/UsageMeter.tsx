import { Progress } from '@/components/ui/progress'

export function UsageMeter({
  label,
  value,
}: {
  label: string
  value: number | null
}) {
  if (value === null || !Number.isFinite(value) || value < 0 || value > 100)
    return '—'
  const formatted = `${value.toFixed(2)}%`
  return (
    <div className="flex items-center gap-2 tabular-nums">
      <Progress
        value={value}
        aria-label={label}
        getValueLabel={() => formatted}
        className="w-14"
      />
      <span className="whitespace-nowrap">{formatted}</span>
    </div>
  )
}
