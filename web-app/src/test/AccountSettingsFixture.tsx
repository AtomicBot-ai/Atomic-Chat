import type { ReactNode } from 'react'
import { SettingsCategoryContext } from '@/lib/settings-context'

export function AccountSettingsFixture({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="settings-detail settings-surface">
      <div className="settings-main">
        <div className="settings-content-column">
          <section
            className="settings-category settings-category-body"
            aria-label={title}
          >
            <SettingsCategoryContext.Provider value={title}>
              <div className="account-settings-body">{children}</div>
            </SettingsCategoryContext.Provider>
          </section>
        </div>
      </div>
    </div>
  )
}
