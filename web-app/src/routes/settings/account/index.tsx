import { createFileRoute, Link } from '@tanstack/react-router'
import { ChevronRight, Network } from '@/components/icons/lucide'
import { route } from '@/constants/routes'
import { AccountPage } from '@/containers/account/AccountPage'
import { useTranslation } from '@/i18n/react-i18next-compat'

export const Route = createFileRoute('/settings/account/')({
  component: AccountSettings,
})

function AccountSettings() {
  const { t } = useTranslation()
  return (
    <AccountPage>
      <Link to={route.account.remote} className="settings-connection-row">
        <Network size={18} aria-hidden />
        <span className="text-sm">{t('common:navigation.remoteModels')}</span>
        <ChevronRight size={14} aria-hidden />
      </Link>
    </AccountPage>
  )
}
