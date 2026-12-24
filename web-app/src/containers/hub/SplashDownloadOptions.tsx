import { useHubSetup } from '@/containers/onboarding/SetupContext'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from '@/components/icons/lucide'
import { useNavigate } from '@tanstack/react-router'
import { listen } from '@tauri-apps/api/event'
import { projectSplashCollection } from '@atomic-chat/core/client'
import type {
  SplashBinding,
  SplashCatalogProfile,
  SplashOwnerKey,
  SplashCatalogCollection,
  SplashCheckResult,
} from '@atomic-chat/core/contracts'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { route } from '@/constants/routes'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatBytes } from '@/lib/utils'
import { parseHubFileUrl } from '@/lib/model-setup'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import {
  engineBuildCatalog,
  engineBuildProxy,
} from '@/services/engine-builds/core'
import type { CatalogModel } from '@/services/models/types'
import { unifiedModelCatalog } from '@/services/unified-model-catalog'
import {
  acquireSplashJob,
  cancelSplashJob,
  checkSplashPlan,
  checkSplashBinding,
  planSplashRebind,
  detachSplashBinding,
  listSplashJobs,
  pauseSplashJob,
  splashJobTask,
  splashJobPlan,
  type SplashJob,
  type SplashReplacementConfirmation,
} from '@/services/splash/install'
import { findInstalledSplashWeight, splashInstallPlan, type SplashInstallPlan } from '@/services/splash/install-plan'
import { splashProfileBindings } from '@/services/splash/bindings'
import { inspectLocalSplashWeights, inspectSplashSnapshot, snapshotChoices, snapshotDrafts, type SplashSnapshot } from '@/services/splash/snapshot'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { switchToModel } from '@/utils/switchModel'

const selectClass =
  'min-w-0 rounded-md border border-input bg-background px-2 py-1 text-sm'

const profileLabel = ({ format, quant, id }: SplashCatalogProfile) =>
  `${format.toUpperCase()} · ${quant} · ${id}`

function message(error: unknown) {
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : String(error)
}

const sameOwner = (a: SplashOwnerKey | undefined, b: SplashOwnerKey | undefined) =>
  a?.provider === b?.provider && a?.model_id === b?.model_id && a?.variant_id === b?.variant_id

export function SplashJobDetails({ id }: { id: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [saved, setSaved] = useState<{ plan?: SplashInstallPlan; error?: string }>()
  useEffect(() => {
    let current = true
    void splashJobPlan(id).then(
      (plan) => { if (current) setSaved({ plan }) },
      (error) => { if (current) setSaved({ error: message(error) }) }
    )
    return () => { current = false }
  }, [id])
  const plan = saved?.plan
  return (
    <div className="mx-auto w-full max-w-3xl space-y-3 px-4 py-6">
      <Button variant="outline" onClick={() => void navigate({
        to: route.hub.index, search: { provider: 'splash' },
      })}>
        {t('hub:splash.backToHub')}
      </Button>
      {plan ? (
        <SplashDownloadOptions
          model={{ model_name: plan.name, description: '', downloads: 0, is_mlx: false }}
          savedJob={{ id, plan }}
        />
      ) : saved?.error ? (
        <p role="alert" className="break-all text-sm text-destructive">{saved.error}</p>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">{t('hub:splash.loadingJob')}</p>
      )}
    </div>
  )
}

export function SplashDownloadOptions({ model, savedJob }: {
  model: CatalogModel
  savedJob?: { id: string; plan: SplashInstallPlan }
}) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const navigate = useNavigate()
  const token = useGeneralSetting((state) => state.huggingfaceToken)
  const active = useEngineVersionsStore((state) => state.engines.splash?.active)
  const providers = useModelProvider((state) => state.providers)
  const setup = useHubSetup()
  const profiles = model.splashProfiles
  const [catalog, setCatalog] = useState<SplashCatalogCollection>()
  const [packageId, selectPackage] = useState<string>()
  const [vision, setVision] = useState(false)
  const [adapter, setAdapter] = useState<string>()
  const [localTarget, setLocalTarget] = useState<{ id: string; path: string }>()
  const [localDraft, setLocalDraft] = useState<string>()
  const [preferDownload, setPreferDownload] = useState(false)
  const [jobs, setJobs] = useState<SplashJob[]>([])
  const [current, setCurrent] = useState<{
    plan: ReturnType<typeof splashInstallPlan>
    result: SplashCheckResult
  }>()
  const [busy, setBusy] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [detach, setDetach] = useState<NonNullable<CatalogModel['splashBindings']>[number]>()
  const [confirmReplacement, setConfirmReplacement] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [draftIndex, selectDraft] = useState(0)
  const [snapshot, setSnapshot] = useState<SplashSnapshot>()
  const installed = useMemo(() => {
    if (!profiles?.length) return model.splashBindings
    const linked = [...(model.splashBindings ?? [])]
    for (const binding of splashProfileBindings(profiles, providers)) {
      if (!linked.some((other) => other.model_id === binding.model_id &&
        other.variant_id === binding.variant_id && sameOwner(other.owner, binding.owner))) {
        linked.push(binding)
      }
    }
    return linked
  }, [model.splashBindings, profiles, providers])
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set())
  const quants = useMemo(() => model.splashCandidate && (!profiles?.length || catalog)
    ? snapshotChoices(model, catalog) : [], [model, profiles, catalog])
  const selectedFile = quants.find(({ path }) => `file:${path}` === packageId)
  const candidate = !profiles?.length || selectedFile ? model.splashCandidate : undefined
  const weight = selectedFile ?? quants[0]
  const availableDrafts = catalog && candidate ? snapshotDrafts(catalog, candidate) : []
  const selectedDraft = availableDrafts[draftIndex] ?? availableDrafts[0]
  const currentSnapshot = snapshot?.url === weight?.path ? snapshot : undefined
  const curatedProfile = candidate ? undefined : (
    profiles?.find(({ id }) => `profile:${id}` === packageId) ??
    profiles?.find(({ recommended }) => recommended) ??
    profiles?.[0]
  )
  const profile = curatedProfile ?? currentSnapshot?.profile
  const shownCatalog = currentSnapshot?.catalog ?? catalog
  const registeredTarget = useMemo(
    () => catalog && curatedProfile && !vision && !localTarget
      ? findInstalledSplashWeight(catalog, curatedProfile, model, providers)
      : undefined,
    [catalog, curatedProfile, vision, localTarget, model, providers]
  )
  const reuseTarget = preferDownload ? undefined : registeredTarget
  const plan = useMemo(
    () =>
      savedJob?.plan ?? (vision ? currentSnapshot?.visionPlan : undefined) ??
      currentSnapshot?.plan ?? (curatedProfile && catalog
        ? splashInstallPlan(catalog, {
            profileId: curatedProfile.id,
            vision,
            adapter,
            localTarget,
            localDraft,
            registeredTarget: reuseTarget,
          })
        : undefined),
    [savedJob?.plan, currentSnapshot, curatedProfile, catalog, vision, adapter, localTarget, localDraft, reuseTarget]
  )
  const check = current?.plan === plan ? current?.result : undefined
  const matches = jobs.filter(
    (entry) =>
      entry.model_id === plan?.descriptor.model_id &&
      entry.variant_id === plan?.descriptor.variant_id &&
      (!entry.owner || sameOwner(entry.owner, plan?.descriptor.owner)) &&
      (entry.phase !== 'installed' ||
        providers.some(({ provider, models }) => provider === 'splash' &&
          models.some(({ splash }) => splash?.model_id === entry.model_id && splash.variant_id === entry.variant_id &&
            (!entry.owner || sameOwner(splash.owner, entry.owner)))))
  )
  const job = savedJob
    ? jobs.find(({ id }) => id === savedJob.id)
    : matches.find(({ phase }) => phase !== 'installed' && phase !== 'cancelled')
      ?? matches.find(({ phase }) => phase === 'installed')
      ?? matches[0]
  const replacement = !savedJob && !localTarget && !reuseTarget ? check?.owner_version : undefined
  const needCatalog = Boolean(curatedProfile || candidate)
  const hasSelection = needCatalog || Boolean(savedJob)

  useEffect(() => {
    if (!hasSelection) return
    let active = true
    const refresh = () =>
      listSplashJobs().then((rows) => {
        if (active) setJobs(rows)
      })
    if (needCatalog) void unifiedModelCatalog()
      .then(projectSplashCollection)
      .then((value) => {
        if (active) setCatalog(value)
      })
      .catch((error) => {
        if (active) setProblem(message(error))
      })
    void refresh().catch((error) => {
      if (active) setProblem(message(error))
    })
    const unlisten = listen<SplashJob>(
      'atomic-splash-job-changed',
      ({ payload }) => {
        if (active)
          setJobs((rows) => [
            payload,
            ...rows.filter(({ id }) => id !== payload.id),
          ])
      }
    )
    return () => {
      active = false
      void unlisten.then((dispose) => dispose()).catch(console.warn)
    }
  }, [hasSelection, needCatalog])

  useEffect(() => {
    if (!plan) return
    let active = true
    setProblem(undefined)
    void checkSplashPlan(plan)
      .then((result) => {
        if (active) setCurrent({ plan, result })
      })
      .catch((error) => {
        if (active) setProblem(message(error))
      })
    return () => {
      active = false
    }
  }, [plan, active])

  useEffect(() => {
    if (!installed?.length) return
    let current = true
    void Promise.all(installed.map(async (binding) => {
      try {
        const check = await checkSplashBinding(binding)
        return check.disk.transfer_bytes > 0 ? binding.fingerprint : undefined
      } catch {
        return undefined
      }
    })).then((checks) => {
      if (current) setUnavailable(new Set(checks.filter((key) => key !== undefined)))
    })
    return () => { current = false }
  }, [installed])

  async function recoverBinding(binding: SplashBinding) {
    const folder = await serviceHub.dialog().open({ directory: true, multiple: false })
    if (typeof folder !== 'string') return
    const plan = await planSplashRebind(binding, folder, model.splashLibrary?.name ?? model.model_name)
    await acquireSplashJob(crypto.randomUUID(), token, plan)
    useModelProvider.getState().setProviders(await serviceHub.providers().getProviders())
  }

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setProblem(undefined)
    try {
      await action()
    } catch (error) {
      setProblem(message(error))
    } finally {
      setBusy(false)
    }
  }

  async function importCandidate() {
    if (!catalog || !candidate || !weight || !selectedDraft) return
    const folder = await serviceHub.dialog().open({ directory: true, multiple: false })
    if (typeof folder === 'string') {
      setVision(false)
      setSnapshot(await inspectLocalSplashWeights(weight.path, folder, selectedDraft, candidate, catalog))
    }
  }

  async function inspectCandidate() {
    if (!catalog || !candidate || !weight || !selectedDraft) return
    const source = parseHubFileUrl(weight.path)
    if (!source) return
    const repo = await serviceHub.models().fetchHuggingFaceRepo(source.repo, token, source.revision)
    if (!repo) throw new Error(t('hub:splash.snapshotUnavailable'))
    setVision(false)
    setSnapshot(await inspectSplashSnapshot(repo, weight.path, selectedDraft, candidate, catalog, token))
  }

  async function installEngine() {
    const proxy = engineBuildProxy()
    const build = await engineBuildCatalog('splash', proxy ? { proxy } : {})
    if (!build.host_backend_id || !build.manifest)
      throw new Error(
        build.host_reason ?? build.manifest_error ?? t('hub:splash.noBuild')
      )
    await installEngineBuildWithProgress('splash', {
      taskId: engineBuildTaskId('splash', build.manifest.tag),
    })
    await useEngineVersionsStore.getState().refresh()
  }

  async function openChat(binding: SplashBinding) {
    const check = await checkSplashBinding(binding)
    if (check.disk.transfer_bytes > 0) throw new Error(t('hub:splash.sourcesMissing'))
    const modelId = binding.launch_id ?? binding.model_id
    if (setup)
      return setup.pick({
        choice: {
          modelId,
          title: modelId,
          provider: 'splash',
          source: 'library',
          matchIds: [modelId],
        },
        engines: [{ id: 'splash', description: 'splash' }],
      })
    await switchToModel({ modelId, providerName: 'splash', serviceHub })
    useModelProvider.getState().selectModelProvider('splash', modelId)
    await navigate({
      to: route.home,
      search: { threadModel: { id: modelId, provider: 'splash' } },
    })
  }

  async function openInstalledJob() {
    if (!job || !plan) return
    const owner = plan.descriptor.owner
    const find = (all: ModelProvider[]) => all.find(({ provider }) => provider === 'splash')?.models
      .find(({ splash }) => splash?.model_id === job.model_id && splash.variant_id === job.variant_id &&
        splash.owner.provider === owner.provider && splash.owner.model_id === owner.model_id &&
        splash.owner.variant_id === owner.variant_id)
    const store = useModelProvider.getState()
    let binding = find(store.providers)
    if (!binding) {
      const current = await serviceHub.providers().getProviders()
      store.setProviders(current)
      binding = find(current)
    }
    if (!binding?.splash) throw new Error(t('hub:splash.bindingUnavailable'))
    await openChat(binding.splash)
  }

  async function acquire(
    replaceVersion?: string,
    approved?: SplashReplacementConfirmation
  ) {
    if (!plan || submittingRef.current || (savedJob && !job)) return
    const newPlan = replaceVersion ? { ...plan, replace_version: replaceVersion } : job ? undefined : plan
    const id = newPlan ? crypto.randomUUID() : job?.id
    if (!id) return
    if (setup && !job && !replaceVersion && !approved && sources && sources[0]) {
      setup.hardware(
        {
          provider: 'splash',
          plan,
          jobId: id,
          gated: sources.some(({ access }) => access !== 'public'),
          target: { repo: sources[0].repo, revision: sources[0].revision },
        },
        false
      )
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    setProblem(undefined)
    try {
      const installed = await acquireSplashJob(id, token, newPlan, approved)
      setJobs((rows) => [installed, ...rows.filter((row) => row.id !== id)])
      if (installed.phase === 'installed') {
        setConfirmReplacement(false)
        useModelProvider.getState().setProviders(await serviceHub.providers().getProviders())
        const result = await checkSplashPlan(plan).catch(() => undefined)
        if (result) setCurrent({ plan, result })
      } else if (installed.preview) {
        setConfirmReplacement(true)
      }
    } catch (error) {
      const latest = await listSplashJobs()
        .then((rows) => rows.find((row) => row.id === id))
        .catch(() => undefined)
      if (latest?.phase !== 'paused' && latest?.phase !== 'cancelled')
        setProblem(message(error))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const installedVariants = installed?.length ? (
    <>
    <h3 className="text-xs font-medium">{t('hub:splash.installedVariants')}</h3>
    <ul className="space-y-2">
      {installed.map((binding) => (
        <li key={JSON.stringify([binding.owner, binding.model_id, binding.variant_id])}
          className="flex items-center justify-between gap-2">
          <div className="min-w-0 break-all text-xs">
            {binding.variant_id}
            {unavailable.has(binding.fingerprint) && <p className="text-muted-foreground">{t('hub:splash.sourcesMissing')}</p>}
          </div>
          <div className="flex min-w-0 flex-wrap justify-end items-center gap-1">
          {binding.owner.provider === 'external' && (
            <Button size="sm" variant="outline" disabled={busy || !active}
              onClick={() => void act(() => recoverBinding(binding))}>
              {t('hub:splash.recoverSources')}
            </Button>
          )}
          <Button size="sm" disabled={busy || !active || unavailable.has(binding.fingerprint)}
            onClick={() => void act(() => openChat(binding))}>
            {t('hub:splash.chat')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => setDetach(binding)}>
            {t('hub:splash.detach')}
          </Button>
          </div>
        </li>
      ))}
    </ul>
    <Dialog open={Boolean(detach)} onOpenChange={(open) => {
      if (!open && !busy) setDetach(undefined)
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('hub:splash.detach')}</DialogTitle>
          <DialogDescription className="break-all">
            {t('hub:splash.detachDescription', { variant: detach?.variant_id })}
          </DialogDescription>
        </DialogHeader>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setDetach(undefined)}>
            {t('hub:splash.cancel')}
          </Button>
          <Button variant="destructive" disabled={busy || !detach} onClick={() => {
            if (!detach) return
            void act(async () => {
              await detachSplashBinding(detach)
              setDetach(undefined)
              useModelProvider.getState().setProviders(await serviceHub.providers().getProviders())
            })
          }}>
            {t('hub:splash.detach')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  ) : null

  const packageLabel = curatedProfile ? profileLabel(curatedProfile) : weight?.model_id
  const packageChooser = !savedJob && packageLabel && (
    <div className="flex min-w-0 max-w-full flex-col items-start gap-1 text-xs">
      <span>{t('hub:splash.variant')}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" className="max-w-full rounded-md"
            aria-label={t('hub:splash.variant')} disabled={busy || submitting || job?.running}>
            <span className="min-w-0 truncate">{packageLabel}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-64 max-w-[min(32rem,90vw)]">
          <DropdownMenuRadioGroup
            value={curatedProfile ? `profile:${curatedProfile.id}` : `file:${weight?.path}`}
            onValueChange={(value) => {
              selectPackage(value)
              setSnapshot(undefined)
              setVision(false)
              setAdapter(undefined)
              setLocalDraft(undefined)
              setPreferDownload(false)
              setProblem(undefined)
            }}
          >
            {!!profiles?.length && (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('hub:splash.recommendedVariants')}</DropdownMenuLabel>
                {profiles.map((row) => (
                  <DropdownMenuRadioItem key={row.id} value={`profile:${row.id}`}>
                    <span className="min-w-0 truncate">{profileLabel(row)}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            )}
            {!!quants.length && (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('hub:splash.otherVariants')}</DropdownMenuLabel>
                {quants.map((quant) => (
                  <DropdownMenuRadioItem key={quant.path} value={`file:${quant.path}`} title={quant.model_id}>
                    <span className="min-w-0 truncate">
                      {[quant.model_id, quant.file_size, parseHubFileUrl(quant.path)?.revision?.slice(0, 12)].filter(Boolean).join(' · ')}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            )}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
  const candidateChooser = candidate && weight && selectedDraft && (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      {availableDrafts.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="max-w-full" disabled={busy || submitting || job?.running}>
              <span className="truncate">{catalog?.sources[selectedDraft.source].repo}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-64 max-w-[min(24rem,90vw)] overflow-auto">
            <DropdownMenuRadioGroup value={String(availableDrafts.indexOf(selectedDraft))} onValueChange={(index) => {
              selectDraft(Number(index))
              setSnapshot(undefined)
              setProblem(undefined)
            }}>
              {availableDrafts.map((draft, index) => (
                <DropdownMenuRadioItem key={JSON.stringify(draft)} value={String(index)}>
                  <span className="truncate">{catalog?.sources[draft.source].repo}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {(!currentSnapshot || currentSnapshot.localFolder) && (
        <Button disabled={busy || submitting || job?.running} onClick={() => void act(inspectCandidate)}>
          {t('hub:splash.inspectSnapshot')}
        </Button>
      )}
      <Button variant="outline" disabled={busy || submitting || job?.running}
        onClick={() => void act(importCandidate)}>
        {t('hub:splash.useFolder')}
      </Button>
    </div>
  )
  if (!profile && !savedJob) {
    return (
      <section className="space-y-3 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-medium">Splash</h2>
        {installedVariants ?? <p className="text-xs text-muted-foreground">
          {t('hub:splash.checkNeeded')}
        </p>}
        {packageChooser}
        {candidateChooser || null}
        {installedVariants && !active && (
          <Button disabled={busy} onClick={() => void act(installEngine)}>
            {t('hub:splash.installEngine')}
          </Button>
        )}
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      </section>
    )
  }
  const sources =
    profile && shownCatalog &&
    [
      profile.target,
      profile.draft,
      ...(profile.adapters?.filter(({ source }) => source === adapter) ?? []),
    ].map(({ source }) => shownCatalog.sources[source])
  const localSource = localTarget?.path ?? reuseTarget?.path ?? currentSnapshot?.localFolder
  const needsToken =
    sources &&
    sources.some(({ access }, index) =>
      !(index === 0 && localSource) && !(index === 1 && localDraft) && access !== 'public'
    ) &&
    !token
  const remoteBytes =
    plan?.files.reduce(
      (total, file) => total + (file.source ? file.size : 0),
      0
    ) ?? 0
  const missingLocal = !!check && check.disk.transfer_bytes > remoteBytes
  const shortfall = check?.disk.volumes?.some(
    (volume) => (volume.shortfall_bytes ?? 0) > 0
  )
  const canAcquire =
    plan &&
    check &&
    !needsToken &&
    !missingLocal &&
    !shortfall &&
    check.compatibility !== 'incompatible'

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
      <h2 className="text-sm font-medium">Splash</h2>
      {installedVariants}
      {savedJob && (
        <div className="min-w-0 space-y-1">
          <h3 className="break-words text-sm font-medium">{savedJob.plan.name}</h3>
          <p className="break-all text-xs text-muted-foreground">{savedJob.plan.descriptor.variant_id}</p>
        </div>
      )}
      {(profile || packageChooser) && <div className="flex flex-wrap gap-3">
        {packageChooser}
        {profile?.vision && (
          <label className="flex flex-col gap-1 text-xs">
            {t('hub:splash.input')}
            <select
              className={selectClass}
              value={vision ? 'vision' : 'text'}
              disabled={busy || submitting || job?.running}
              onChange={(event) => setVision(event.target.value === 'vision')}
            >
              <option value="text">{t('hub:splash.text')}</option>
              <option value="vision">{t('hub:splash.vision')}</option>
            </select>
          </label>
        )}
        {profile?.adapters?.length ? (
          <label className="flex flex-col gap-1 text-xs">
            {t('hub:splash.adapter')}
            <select
              className={selectClass}
              value={adapter ?? ''}
              disabled={busy || submitting || job?.running}
              onChange={(event) => setAdapter(event.target.value || undefined)}
            >
              <option value="">{t('hub:splash.noAdapter')}</option>
              {profile.adapters.map(({ source }) => (
                <option key={source} value={source}>
                  {catalog?.sources[source].repo ?? source}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>}
      {candidateChooser || null}
      <ul className="space-y-1 break-all text-xs text-muted-foreground">
        {sources?.map((source, index) => (
          <li key={`${source.repo}/${source.revision}/${index}`}>
            {index === 0 && localSource ? (
              localSource
            ) : index === 1 && localDraft ? (
              localDraft
            ) : (
              <>
                {source.repo} · {source.revision.slice(0, 12)}
                {source.access !== 'public' && ` · ${t('hub:splash.gated')}`}
              </>
            )}
          </li>
        ))}
      </ul>
      {plan && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('hub:splash.files')}</summary>
          <ul className="mt-1 max-h-40 space-y-1 overflow-auto break-all">
            {plan.files.map(({ group, role, relative_path }) => (
              <li key={JSON.stringify([group, relative_path])}>
                {role === 'ple' ? 'PLE' : t(`hub:splash.fileGroup.${group}`)} · {relative_path}
              </li>
            ))}
          </ul>
        </details>
      )}
      {registeredTarget && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!preferDownload} disabled={busy || submitting || job?.running}
            onChange={(event) => setPreferDownload(!event.target.checked)} />
          {t('hub:splash.reuseTarget')}
        </label>
      )}
      {check && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            {t('hub:splash.toDownload', {
              size: formatBytes(check.disk.transfer_bytes) || '0 B',
            })}
          </p>
          {check.disk.volumes?.map((volume) => (
            <div key={volume.device}>
              <p>{t('hub:splash.peakSpace', { size: formatBytes(volume.peak_bytes) })}</p>
              {!!volume.shortfall_bytes && (
                <p role="status">{t('hub:splash.spaceShortfall', {
                  size: formatBytes(volume.shortfall_bytes),
                })}</p>
              )}
            </div>
          ))}
          {check.disk.verification_required_bytes > 0 && (
            <p>{t('hub:splash.verifyBytes', { size: formatBytes(check.disk.verification_required_bytes) })}</p>
          )}
          {check.memory.source === 'unknown' && (
            <>
              {check.memory.host_unified_bytes && (
                <p>{t('hub:splash.hostMemory', { size: formatBytes(check.memory.host_unified_bytes) })}</p>
              )}
              <p>{check.memory.warning}</p>
            </>
          )}
          {check.memory.source === 'splash-status' && (
            <>
              <p>{t('hub:splash.contextLimit', { count: check.memory.max_context_tokens })}</p>
              {check.memory.metal_allocated_bytes != null && (
                <p>{t('hub:splash.allocatedMemory', { size: formatBytes(check.memory.metal_allocated_bytes) || '0 B' })}</p>
              )}
            </>
          )}
          {check.reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      )}
      {missingLocal && (
        <p role="alert" className="text-sm text-destructive">
          {t('hub:splash.localFilesMissing')}
        </p>
      )}
      {needsToken && (
        <p role="status" className="text-sm">
          {t('hub:splash.tokenNeeded')}
        </p>
      )}
      {(problem ?? job?.error) && (
        <p role="alert" className="text-sm text-destructive">
          {problem ?? job?.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {job?.phase === 'installed' && active ? (
          <>
            {!installed?.some((binding) =>
              binding.model_id === job.model_id && binding.variant_id === job.variant_id &&
              sameOwner(binding.owner, plan?.descriptor.owner)
            ) && (
              <Button disabled={busy} onClick={() => void act(() => openInstalledJob())}>
                {t('hub:splash.chat')}
              </Button>
            )}
            {replacement && (
              <Button variant="outline" disabled={busy || submitting || !canAcquire}
                onClick={() => void acquire(replacement)}>
                {t('hub:splash.prepareReplacement')}
              </Button>
            )}
          </>
        ) : setup && !active && !job && !savedJob && canAcquire ? (
          <Button disabled={busy || submitting} onClick={() => void acquire()}>
            {t('hub:download')}
          </Button>
        ) : !active ? (
          <Button disabled={busy} onClick={() => void act(installEngine)}>
            {t('hub:splash.installEngine')}
          </Button>
        ) : job?.running ? (
          <>
            <span role="status" className="text-xs text-muted-foreground">
              {t(`hub:splash.phase.${job.phase}`)}
            </span>
            {job.phase === 'transferring' && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act(() => pauseSplashJob(splashJobTask(job.id)))
                }
              >
                {t('hub:splash.pause')}
              </Button>
            )}
            {job.phase !== 'publishing' && (
              <Button variant="outline" disabled={busy}
                onClick={() => void act(() => cancelSplashJob(splashJobTask(job.id)))}>
                {t('hub:splash.cancel')}
              </Button>
            )}
          </>
        ) : job?.preview ? (
          <>
            <Button disabled={busy || submitting} onClick={() => setConfirmReplacement(true)}>
              {t('hub:splash.confirmReplacement')}
            </Button>
            <Button variant="outline" disabled={busy || submitting}
              onClick={() => void act(() => cancelSplashJob(splashJobTask(job.id)))}>
              {t('hub:splash.cancel')}
            </Button>
          </>
        ) : !job && replacement ? (
          <Button disabled={busy || submitting || !canAcquire} onClick={() => void acquire(replacement)}>
            {t('hub:splash.prepareReplacement')}
          </Button>
        ) : (
          <Button
            disabled={busy || submitting || (!job && (Boolean(savedJob) || !canAcquire))}
            onClick={() => void acquire()}
          >
            {t(job?.phase === 'cancelled' || job?.phase === 'failed'
              ? 'hub:splash.retry'
              : job ? 'hub:splash.resume' : check?.disk.transfer_bytes === 0
                ? 'hub:splash.prepareModel' : 'hub:splash.installModel')}
          </Button>
        )}
        {job && !job.preview && (job.phase === 'failed' || job.phase === 'paused') && (
          <Button variant="outline" disabled={busy || submitting}
            onClick={() => void act(() => cancelSplashJob(splashJobTask(job.id)))}>
            {t('hub:splash.cancel')}
          </Button>
        )}
        {job?.phase === 'cancelled' && job.retain_downloads && (
          <Button variant="outline" disabled={busy || submitting}
            onClick={() => void act(() => cancelSplashJob(splashJobTask(job.id)))}>
            {t('hub:splash.discardDownload')}
          </Button>
        )}
        {curatedProfile && (
          <>
            <Button
              variant="outline"
              disabled={busy || submitting || job?.running}
              onClick={() =>
                void act(async () => {
                  if (localTarget) return setLocalTarget(undefined)
                  const selection = await serviceHub.dialog().open({ directory: true, multiple: false })
                  if (typeof selection === 'string') {
                    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(selection))
                    const id = Array.from(new Uint8Array(digest), (byte) =>
                      byte.toString(16).padStart(2, '0')).join('')
                    setLocalTarget({ id, path: selection })
                  }
                })
              }
            >
              {t(localTarget ? 'hub:splash.useDownload' : 'hub:splash.useFolder')}
            </Button>
            <Button variant="outline" disabled={busy || submitting || job?.running}
              onClick={() => void act(async () => {
                if (localDraft) return setLocalDraft(undefined)
                const folder = await serviceHub.dialog().open({ directory: true, multiple: false })
                if (typeof folder === 'string') setLocalDraft(folder)
              })}>
              {t(localDraft ? 'hub:splash.downloadDraft' : 'hub:splash.useDraftFolder')}
            </Button>
          </>
        )}
      </div>
      {job?.preview && (
        <Dialog open={confirmReplacement} onOpenChange={setConfirmReplacement}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('hub:splash.confirmReplacement')}</DialogTitle>
              <DialogDescription>{t('hub:splash.replaceDescription')}</DialogDescription>
            </DialogHeader>
            <ul className="max-h-40 list-disc overflow-auto break-all pl-5 text-sm">
              {job.preview.dependencies.map((binding) => (
                <li key={binding.fingerprint}>
                  {binding.variant_id}{' '}
                  <span className="text-muted-foreground">({binding.owner.provider}/{binding.owner.model_id})</span>
                </li>
              ))}
            </ul>
            {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={submitting} onClick={() => setConfirmReplacement(false)}>
                {t('hub:splash.cancel')}
              </Button>
              <Button disabled={submitting} onClick={() => {
                if (job.preview) {
                  const { revision, dependencies } = job.preview
                  void acquire(undefined, { revision, dependencies })
                }
              }}>
                {t('hub:splash.switchGeneration')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
