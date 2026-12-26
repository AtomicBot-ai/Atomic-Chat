import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { Card, CardItem } from '@/containers/Card'

import { RenderMarkdown } from '@/containers/RenderMarkdown'
import { ExtensionManager } from '@/lib/extension'
import { useTranslation } from '@/i18n/react-i18next-compat'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.extensions as any)({
  component: ExtensionsContent,
})

function ExtensionsContent() {
  const { t } = useTranslation()
  const extensions = ExtensionManager.getInstance().listExtensions()
  if (extensions.length === 0) {
    return (
      <p className="settings-support-text">
        {t('settings:extensions.empty')}
      </p>
    )
  }
  return (
    <Card>
      {extensions.map((item) => (
        <CardItem
          key={item.name}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 wrap-anywhere font-medium">
                {item.productName ?? item.name}
              </span>
              <span className="bg-foreground/10 px-1 py-0.5 rounded text-foreground/70 text-xs">
                v{item.version}
              </span>
            </span>
          }
          description={
            <RenderMarkdown
              content={item.description ?? ''}
              components={{
                // Make links open in a new tab
                a: ({ ...props }) => (
                  <a
                    {...props}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                ),
                // Custom paragraph component remove margin
                p: ({ ...props }) => (
                  <p {...props} className="mb-0!" />
                ),
              }}
            />
          }
        />
      ))}
    </Card>
  )
}
