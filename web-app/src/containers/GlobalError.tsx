import { useEffect } from 'react'
import { CircleAlert, RefreshCw } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { ErrorDetails } from '@/components/ui/error-details'
import i18n from '@/i18n/setup'

export default function GlobalError({ error }: { error: unknown }) {
  useEffect(() => {
    document.getElementById('initial-loader')?.remove()
    document.body.classList.add('loaded')
    console.error('Error in root route:', error)
  }, [error])

  // This fallback can render outside the application's translation provider.
  const t = i18n.t
  const diagnostic =
    error instanceof Error ? error.stack || error.message : String(error)

  return (
    <main className="flex h-dvh w-full overflow-auto bg-background p-6 text-foreground">
      <section
        className="m-auto w-full min-w-0 max-w-md"
        aria-labelledby="global-error-title"
      >
        <div role="alert" aria-labelledby="global-error-title">
          <div className="mb-4 grid size-11 place-items-center rounded-2xl bg-destructive/10 text-destructive">
            <CircleAlert size={22} aria-hidden="true" />
          </div>
          <h1
            id="global-error-title"
            className="text-2xl font-semibold tracking-tight"
          >
            {t('common:pageError.title')}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {t('common:pageError.description')}
          </p>
        </div>
        <div className="mb-3 mt-5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            autoFocus
            onClick={() => window.location.reload()}
          >
            <RefreshCw aria-hidden="true" />
            {t('common:pageError.reload')}
          </Button>
          <Button asChild variant="ghost" size="sm">
            <a
              href="https://discord.com/invite/8wGSsvmg4V"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('common:pageError.support')}
            </a>
          </Button>
        </div>
        {diagnostic && (
          <ErrorDetails
            label={t('chat:turnRecovery.details')}
            text={diagnostic}
          />
        )}
      </section>
    </main>
  )
}
