import { ArrowDownToLine } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Card } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { CatalogPackage } from '@/lib/pi/package-catalog'
import type { InstalledPackage } from '@/stores/pi-packages'

export function PiPackageCard({
  item,
  installed,
  enabled,
  available,
  onDetails,
  onToggle,
}: {
  item: CatalogPackage
  installed?: InstalledPackage
  enabled: boolean
  available: boolean
  onDetails: () => void
  onToggle?: (enabled: boolean) => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t('common:piPackages.' + key)
  const shortName =
    (item.name.split('/').pop() || item.name).replace(/^pi-/, '') || item.name
  const hue = Array.from(item.name).reduce(
    (n, ch) => (n * 31 + ch.charCodeAt(0)) % 360,
    0
  )
  return (
    <Card className="relative flex h-full flex-col gap-3 rounded-lg p-4">
      <div className="grid min-w-0 grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3">
        <span
          aria-hidden="true"
          style={{ backgroundColor: `hsl(${hue} 48% 36%)` }}
          className="grid size-10 place-items-center rounded-lg font-studio text-lg font-semibold uppercase text-white"
        >
          {shortName.slice(0, 2)}
        </span>
        <div className="min-w-0">
          <div
            title={item.name}
            className="line-clamp-2 break-all text-base font-medium leading-tight text-foreground"
          >
            {item.name}
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-1 text-xs">
            {installed ? (
              <>
                <span className="rounded-full bg-secondary px-1.5 text-secondary-foreground">
                  {label(
                    installed.localSource ? 'localPackage' : 'installedStatus'
                  )}
                </span>
                <span className="truncate">{installed.version}</span>
              </>
            ) : (
              <>
                <ArrowDownToLine className="size-3 shrink-0" />
                <span>
                  {item.downloads.toLocaleString()} {label('monthly')}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={installed ? 'outline' : 'default'}
            aria-label={
              label(installed ? 'manage' : 'install') + ' ' + item.name
            }
            className="after:absolute after:inset-0 after:rounded-lg"
            onClick={onDetails}
          >
            {label(installed ? 'manage' : 'install')}
          </Button>
          {installed && onToggle && (
            <Switch
              className="relative z-10"
              checked={enabled && available}
              disabled={!available}
              aria-label={label('enable') + ' ' + item.name}
              onCheckedChange={onToggle}
            />
          )}
        </div>
      </div>
      <p className="line-clamp-3 break-words text-sm leading-normal text-muted-foreground">
        {installed?.description || item.description}
      </p>
    </Card>
  )
}
