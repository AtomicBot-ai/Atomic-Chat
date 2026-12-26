import { settingsCatalog } from '@/lib/settings-catalog'
import { ChevronRight } from '@/components/icons/lucide'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { createFileRoute, Link } from '@tanstack/react-router'
import { settingsDestination } from '@/lib/settings-navigation'

export const Route = createFileRoute('/settings/connections')({
  component: ConnectionSettings,
})

export function ConnectionSettings() {
  const { t } = useTranslation()
  return (
    <div className="settings-connection-list">
      {settingsCatalog
        .filter((entry) => entry.parent === '/settings/connections')
        .map(({ path, label, Icon }) => (
          <Link
            key={path}
            {...settingsDestination(path)}
            className="settings-connection-row"
          >
            <Icon size={18} aria-hidden="true" />
            <span>
              <strong>{t(label)}</strong>
              <small>
                {t(
                  `common:settingsWindow.connectionHints.${path.split('/').at(-1)}`
                )}
              </small>
            </span>
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
        ))}
    </div>
  )
}
