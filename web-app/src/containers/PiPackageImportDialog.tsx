import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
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
import { npmManifest, readPackageConfig } from '@/lib/pi/package-catalog'
import { installPackage, importPackageFolder } from '@/stores/pi-packages'

export function PiPackageImportDialog({
  mode,
  close,
  onImported,
}: {
  mode: 'folder' | 'config'
  close: () => void
  onImported: () => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t('common:piPackages.' + key)
  const hub = useServiceHub()
  const [config, setConfig] = useState('')
  const [folder, setFolder] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isFolder = mode === 'folder'

  async function pickFolder() {
    try {
      const path = await hub.dialog().open({ directory: true, multiple: false })
      if (typeof path === 'string') {
        setFolder(path)
        setError('')
      }
    } catch (reason) {
      setError(String(reason))
    }
  }

  async function importPackages() {
    setError('')
    setBusy(true)
    try {
      if (isFolder) {
        await importPackageFolder(folder)
      } else {
        let sources
        try {
          sources = readPackageConfig(config)
        } catch {
          setError(label('invalidConfig'))
          return
        }
        // Validate every source before modifying the inventory. Keep remaining entries
        // in the editor if a later installation fails.
        const packages = await Promise.all(
          sources.map(({ name, version }) => npmManifest(name, version))
        )
        for (const [i, pkg] of packages.entries()) {
          await installPackage(pkg)
          setConfig(
            JSON.stringify(
              { packages: sources.slice(i + 1).map((entry) => entry.source) },
              null,
              2
            )
          )
        }
      }
      onImported()
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {label(isFolder ? 'addPackage' : 'importConfig')}
          </DialogTitle>
          <DialogDescription>
            {label(isFolder ? 'folderHint' : 'configHint')}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">{label('installScope')} {label('executable')}</p>
        {isFolder ? (
          <div className="flex min-w-0 flex-col items-start gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void pickFolder()}
            >
              {label('chooseFolder')}
            </Button>
            {folder && (
              <span className="break-all text-sm text-muted-foreground">
                {folder}
              </span>
            )}
          </div>
        ) : (
          <>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {label('jsonFile')}
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={async (event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  try {
                    setConfig(await file.text())
                    setError('')
                  } catch (reason) {
                    setError(String(reason))
                  }
                }}
              />
            </label>
            <Textarea
              aria-label="JSON"
              className="min-h-32 font-mono"
              disabled={busy}
              placeholder={
                '{\n  "packages": ["npm:@scope/my-package@1.0.0"]\n}'
              }
              value={config}
              onChange={(e) => {
                setConfig(e.target.value)
                setError('')
              }}
            />
          </>
        )}
        <p className="text-sm text-muted-foreground">{label('executable')}</p>
        {error && (
          <p role="alert" className="break-words text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={busy || !(isFolder ? folder : config.trim())}
            onClick={() => void importPackages()}
          >
            {label(busy ? 'working' : 'importAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
