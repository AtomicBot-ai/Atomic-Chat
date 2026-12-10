import { useEffect, useMemo, useState } from 'react'
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { ArrowLeft, ChevronRight, FileJson, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { PiPackageCard } from '@/containers/PiPackageCard'
import { PiPackageImportDialog } from '@/containers/PiPackageImportDialog'
import HeaderPage from '@/containers/HeaderPage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useServiceHub } from '@/hooks/useServiceHub'
import { route } from '@/constants/routes'
import {
  cachedCatalog,
  catalogLifetime,
  fetchCatalog,
  packageManifest,
  searchPackages,
  type CatalogPackage,
  type resourceTypes,
} from '@/lib/pi/package-catalog'
import {
  usePackageSelection,
  usePiPackages,
  loadInstalled,
  installPackage,
  removePackage,
  usablePackage,
  type InstalledPackage,
  selectedPackageIds,
} from '@/stores/pi-packages'

export const Route = createFileRoute('/settings/pi-packages')({
  beforeLoad: () => {
    if (!IS_TAURI || IS_IOS || IS_ANDROID)
      throw redirect({ to: route.settings.general })
  },
  validateSearch: (search: Record<string, unknown>) => ({
    scope: typeof search.scope === 'string' ? search.scope : undefined,
    restricted: search.restricted === true || undefined,
  }),
  component: PackageRoute,
})

function PackageRoute() {
  const { scope, restricted } = Route.useSearch()
  const router = useRouter()
  return (
    <PackagesPage
      scope={scope}
      restricted={Boolean(restricted)}
      back={() => router.history.back()}
    />
  )
}

type Details = {
  item: CatalogPackage
  installed?: InstalledPackage
  update?: boolean
}

export function PackagesPage({
  scope,
  restricted,
  back,
}: {
  scope?: string
  restricted: boolean
  back: () => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t('common:piPackages.' + key)
  const hub = useServiceHub()
  const [cached] = useState(cachedCatalog)
  const [index, setIndex] = useState(cached?.index)
  const [catalogError, setCatalogError] = useState('')
  const [retry, setRetry] = useState(0)
  const [tab, setTab] = useState<'catalog' | 'installed'>('catalog')
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const [limit, setLimit] = useState(50)
  const [importMode, setImportMode] = useState<'folder' | 'config'>()
  const [details, setDetails] = useState<Details>()
  const [kinds, setKinds] = useState<(typeof resourceTypes)[number][] | null>()
  const [detailError, setDetailError] = useState('')
  const [detailRetry, setDetailRetry] = useState(0)
  const inventory = usePiPackages()
  const selected = usePackageSelection((s) =>
    selectedPackageIds(s, scope ?? '')
  )

  useEffect(() => {
    void loadInstalled(true)
  }, [])
  useEffect(() => {
    if (!retry && cached && Date.now() - cached.fetchedAt < catalogLifetime)
      return
    const controller = new AbortController()
    setCatalogError('')
    void fetchCatalog(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setIndex(result)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setCatalogError(String(e))
      })
    return () => controller.abort()
  }, [cached, retry])
  useEffect(() => {
    setKinds(undefined)
    setDetailError('')
    if (!details || (details.installed && !details.update)) return
    const controller = new AbortController()
    void packageManifest(details.item, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setKinds(value)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setDetailError(String(e))
      })
    return () => controller.abort()
  }, [details, detailRetry])

  const results = useMemo(
    () => searchPackages(index?.packages ?? [], query, all),
    [index, query, all]
  )
  const installedByName = new Map(inventory.installed.map((p) => [p.name, p]))
  const catalogByName = useMemo(
    () => new Map(index?.packages.map((p) => [p.name, p])),
    [index]
  )
  const rows =
    tab === 'installed'
      ? inventory.installed
          .filter((p) =>
            (p.name + ' ' + p.description)
              .toLowerCase()
              .includes(query.toLowerCase())
          )
          .map((p) => ({
            ...p,
            downloads: catalogByName.get(p.name)?.downloads ?? 0,
          }))
      : results
  const local = details?.installed
  const declared =
    local && !details?.update
      ? [
          ...(local.extensions ? ['extensions'] : []),
          ...(local.prompts.length ? ['prompts'] : []),
          ...(local.skills.length ? ['skills'] : []),
          ...(local.themes ? ['themes'] : []),
        ]
      : kinds
  const themeOnly = declared?.length === 1 && declared[0] === 'themes'
  const allowed = !(
    restricted &&
    declared &&
    !declared.some((k) => k === 'prompts' || k === 'skills')
  )
  const enable = Boolean(scope && allowed)
  const needsInstall = !local || details?.update
  const active = local && selected.includes(local.id)

  async function apply() {
    if (!details) return
    try {
      const record = needsInstall
        ? await installPackage(details.item)
        : details.installed!
      if (
        !details.update &&
        enable &&
        scope &&
        usablePackage(record, restricted)
      ) {
        usePackageSelection.getState().setPackage(scope, record.id, true)
        back()
      } else {
        setDetails(undefined)
        setTab('installed')
      }
    } catch (e) {
      setDetailError(String(e))
    }
  }
  async function uninstall() {
    if (!local) return
    try {
      await removePackage(local)
      usePackageSelection.getState().forgetPackage(local.id)
      setDetails(undefined)
    } catch (e) {
      setDetailError(String(e))
    }
  }

  return (
    <div className="flex h-svh w-full min-w-0 flex-col">
      <HeaderPage>
        <div className="flex min-w-0 items-center justify-between gap-2 pe-3">
          <span className="truncate font-studio text-base font-medium">
            {label('title')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              aria-label={label('importConfig')}
              title={label('importConfig')}
              onClick={() => setImportMode('config')}
            >
              <FileJson className="size-4 text-muted-foreground" />
              <span className="hidden sm:inline">{label('importConfig')}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={label('addPackage')}
              title={label('addPackage')}
              onClick={() => setImportMode('folder')}
            >
              <Plus className="size-4 text-muted-foreground" />
              <span className="hidden sm:inline">{label('addPackage')}</span>
            </Button>
          </div>
        </div>
      </HeaderPage>
      <main className="min-h-0 flex-1 overflow-y-auto p-4 pt-0">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 pt-4">
          {scope && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={back}
            >
              <ArrowLeft />
              {label('back')}
            </Button>
          )}
          <div>
            <h1 className="font-studio text-lg font-medium text-foreground">
              {label('pageTitle')}
            </h1>
            <p className="text-sm text-muted-foreground">
              {label('pageDescription')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1">
              {(['catalog', 'installed'] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={tab === value ? 'secondary' : 'ghost'}
                  aria-pressed={tab === value}
                  onClick={() => {
                    setTab(value)
                    setLimit(50)
                  }}
                >
                  {label(value)}
                </Button>
              ))}
            </div>
            <div className="relative min-w-0">
              <Search
                aria-hidden
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                className="ps-9"
                type="search"
                aria-label={label('search')}
                placeholder={label('search')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLimit(50)
                }}
              />
            </div>
          </div>
          {tab === 'catalog' && catalogError && (
            <div role="status">
              {index ? label('cached') : label('unavailable')}{' '}
              <Button variant="link" onClick={() => setRetry((n) => n + 1)}>
                {label('retry')}
              </Button>
            </div>
          )}
          {inventory.error && (
            <div role="alert">
              {inventory.error}{' '}
              <Button variant="link" onClick={() => void loadInstalled(true)}>
                {label('retry')}
              </Button>
            </div>
          )}
          {tab === 'catalog' && !query.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">
                {label(all ? 'all' : 'popular')}
              </h2>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAll(!all)
                  setLimit(50)
                }}
              >
                {label(all ? 'popular' : 'all')}
                <ChevronRight />
              </Button>
            </div>
          )}
          {rows.length === 0 && (
            <p className="text-sm text-muted-foreground" role="status">
              {label(
                tab === 'catalog' && !index
                  ? catalogError
                    ? 'noCache'
                    : 'loading'
                  : tab === 'installed' && !inventory.loaded && !inventory.error
                    ? 'loading'
                    : query
                      ? 'noResults'
                      : 'empty'
              )}
            </p>
          )}
          <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2">
            {rows.slice(0, limit).map((item) => {
              const installed = installedByName.get(item.name)
              return (
                <PiPackageCard
                  key={item.name}
                  item={item}
                  installed={installed}
                  enabled={Boolean(
                    installed &&
                      usablePackage(installed, restricted) &&
                      selected.includes(installed.id)
                  )}
                  available={Boolean(
                    installed && usablePackage(installed, restricted)
                  )}
                  onDetails={() => {
                    setDetailError('')
                    setKinds(undefined)
                    setDetails({
                      item: installed ? { ...item, ...installed } : item,
                      installed,
                    })
                  }}
                  onToggle={
                    scope && installed
                      ? (on) =>
                          usePackageSelection
                            .getState()
                            .setPackage(scope, installed.id, on)
                      : undefined
                  }
                />
              )
            })}
          </div>
          {limit < rows.length && (
            <Button variant="outline" onClick={() => setLimit((n) => n + 50)}>
              {label('more')}
            </Button>
          )}
        </div>
      </main>
      {importMode && (
        <PiPackageImportDialog
          mode={importMode}
          close={() => setImportMode(undefined)}
          onImported={() => {
            setImportMode(undefined)
            setQuery('')
            setLimit(50)
            setTab('installed')
          }}
        />
      )}
      <Dialog
        open={Boolean(details)}
        onOpenChange={(open) => {
          if (!open && !inventory.busy) setDetails(undefined)
        }}
      >
        {details && (
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="break-all">
                {details.item.name}
              </DialogTitle>
              <DialogDescription>{details.item.description}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2 text-sm">
              <span>
                {label('version')}{' '}
                {needsInstall ? details.item.version : local?.version}
              </span>
              {local?.localSource ? (
                <p>{label('localPackage')}</p>
              ) : (
                <Button
                  size="sm"
                  variant="link"
                  className="self-start px-0"
                  onClick={() =>
                    void hub
                      .opener()
                      .open(
                        'https://www.npmjs.com/package/' + details.item.name
                      )
                      .catch((e) => toast.error(String(e)))
                  }
                >
                  npm ↗
                </Button>
              )}
              <p>
                {declared
                  ? declared.map((k) => label(k)).join(' · ')
                  : label(
                      kinds === undefined && !detailError
                        ? 'loading'
                        : 'inspect'
                    )}
              </p>
              {(!declared || declared.includes('extensions')) && (
                <p>{label('executable')}</p>
              )}
              {themeOnly && <p>{label('themeOnly')}</p>}
              {restricted && (!declared || declared.includes('extensions')) && (
                <p>{label('restricted')}</p>
              )}
              {detailError && (
                <div role="alert">
                  {detailError}{' '}
                  <Button
                    variant="link"
                    onClick={() => setDetailRetry((n) => n + 1)}
                  >
                    {label('retry')}
                  </Button>
                </div>
              )}
            </div>
            <DialogFooter className="flex-wrap">
              {local && !details.update && (
                <Button
                  variant="destructive"
                  disabled={Boolean(inventory.busy)}
                  onClick={() => void uninstall()}
                >
                  {label('remove')}
                </Button>
              )}
              {local &&
                !details.update &&
                !local.localSource &&
                catalogByName.get(local.name) &&
                catalogByName.get(local.name)?.version !== local.version && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setKinds(undefined)
                      setDetails({
                        item: catalogByName.get(local.name)!,
                        installed: local,
                        update: true,
                      })
                    }}
                  >
                    {label('update')}
                  </Button>
                )}
              {(needsInstall || (enable && !active)) && (
                <Button
                  disabled={Boolean(
                    inventory.busy ||
                      themeOnly ||
                      (needsInstall && kinds === undefined)
                  )}
                  onClick={() => void apply()}
                >
                  {label(
                    inventory.busy
                      ? 'working'
                      : details.update
                        ? 'update'
                        : needsInstall
                          ? enable
                            ? 'installEnable'
                            : 'install'
                          : 'enable'
                  )}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
