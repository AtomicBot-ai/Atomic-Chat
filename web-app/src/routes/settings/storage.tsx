import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useEffect, useState } from 'react'
import ChangeDataFolderLocation from '@/containers/dialogs/ChangeDataFolderLocation'
import LocalModelLocationsCard from '@/containers/LocalModelLocationsCard'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useExportLogs } from '@/hooks/useExportLogs'
import {
  IconFolder,
  IconLogs,
  IconDownload,
  IconCopy,
  IconCopyCheck,
} from '@/components/icons/tabler'
import { toast } from 'sonner'
import { SystemEvent } from '@/types/events'
import { Input } from '@/components/ui/input'
import { isRootDir } from '@/utils/path'

const TOKEN_VALIDATION_TIMEOUT_MS = 10_000

export const Route = createFileRoute('/settings/storage')({
  component: Storage,
})

function Storage() {
  const { t } = useTranslation()
  const { huggingfaceToken, setHuggingfaceToken } = useGeneralSetting()
  const serviceHub = useServiceHub()
  const { exportLogs, exporting: exportingLogs } = useExportLogs()
  const openFileTitle = (): string => {
    if (IS_MACOS) {
      return t('settings:general.showInFinder')
    } else if (IS_WINDOWS) {
      return t('settings:general.showInFileExplorer')
    } else {
      return t('settings:general.openContainingFolder')
    }
  }
  const [janDataFolder, setJanDataFolder] = useState<string | undefined>()
  const [isCopied, setIsCopied] = useState(false)
  const [selectedNewPath, setSelectedNewPath] = useState<string | null>(null)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [isValidatingToken, setIsValidatingToken] = useState(false)
  useEffect(() => {
    const fetchDataFolder = async () => {
      const path = await serviceHub.app().getJanDataFolder()
      setJanDataFolder(path)
    }

    fetchDataFolder()
  }, [serviceHub])
  const handleOpenLogs = async () => {
    try {
      await serviceHub.window().openLogsWindow()
    } catch (error) {
      console.error('Failed to open logs window:', error)
    }
  }

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setIsCopied(true)
      setTimeout(() => setIsCopied(false), 2000) // Reset after 2 seconds
    } catch (error) {
      console.error('Failed to copy to clipboard:', error)
    }
  }

  const handleDataFolderChange = async () => {
    const selectedPath = await serviceHub.dialog().open({
      multiple: false,
      directory: true,
      defaultPath: janDataFolder,
    })

    if (selectedPath === janDataFolder) return
    if (selectedPath !== null) {
      setSelectedNewPath(selectedPath as string)
      setIsDialogOpen(true)
    }
  }

  const confirmDataFolderChange = async () => {
    if (selectedNewPath) {
      try {
        await serviceHub.models().stopAllModels()
        serviceHub.events().emit(SystemEvent.KILL_SIDECAR)
        setTimeout(async () => {
          try {
            // Prevent relocating to root directory (e.g., C:\ or D:\ on Windows, / on Unix)
            if (isRootDir(selectedNewPath))
              throw new Error(t('settings:general.couldNotRelocateToRoot'))
            await serviceHub.app().relocateJanDataFolder(selectedNewPath)
            setJanDataFolder(selectedNewPath)
            // Only relaunch if relocation was successful
            window.core?.api?.relaunch()
            setSelectedNewPath(null)
            setIsDialogOpen(false)
          } catch (error) {
            console.error(error)
            // A refused command arrives as the string Rust returned, which says
            // what went wrong (no permission, no space, a folder inside the
            // current one); only something else falls back to the general text.
            toast.error(
              error instanceof Error
                ? error.message
                : typeof error === 'string' && error
                  ? error
                  : t('settings:general.failedToRelocateDataFolder')
            )
          }
        }, 1000)
      } catch (error) {
        console.error('Failed to relocate data folder:', error)
        // Revert the data folder path on error
        const originalPath = await serviceHub.app().getJanDataFolder()
        setJanDataFolder(originalPath)

        toast.error(t('settings:general.failedToRelocateDataFolderDesc'))
      }
    }
  }
  return (
    <>
      {/* Data folder - Desktop only */}
      <Card title={t('common:dataFolder')}>
        <CardItem
          title={t('settings:dataFolder.appData', {
            ns: 'settings',
          })}
          align="start"
          className="items-start flex-row gap-2"
          description={
            <>
              <span>
                {t('settings:dataFolder.appDataDesc', {
                  ns: 'settings',
                })}
                &nbsp;
              </span>
              <div className="flex items-center gap-2 mt-1 ">
                <div className="truncate">
                  <span
                    title={janDataFolder}
                    className="bg-secondary text-xs p-1 rounded-sm"
                  >
                    {janDataFolder}
                  </span>
                </div>
                <button
                  onClick={() =>
                    janDataFolder && copyToClipboard(janDataFolder)
                  }
                  className="cursor-pointer flex items-center justify-center rounded-sm bg-secondary transition-all duration-200 ease-in-out p-1"
                  title={
                    isCopied
                      ? t('settings:general.copied')
                      : t('settings:general.copyPath')
                  }
                >
                  {isCopied ? (
                    <div className="flex items-center gap-1">
                      <IconCopyCheck
                        size={14}
                        className="text-green-500 dark:text-green-600"
                      />
                      <span className="text-xs leading-0">
                        {t('settings:general.copied')}
                      </span>
                    </div>
                  ) : (
                    <IconCopy size={14} className="text-muted-foreground" />
                  )}
                </button>
              </div>
            </>
          }
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                title={t('settings:dataFolder.appData')}
                onClick={handleDataFolderChange}
              >
                <IconFolder size={12} className="text-muted-foreground" />
                <span>{t('settings:general.changeLocation')}</span>
              </Button>
              {selectedNewPath && (
                <ChangeDataFolderLocation
                  currentPath={janDataFolder || ''}
                  newPath={selectedNewPath}
                  onConfirm={confirmDataFolderChange}
                  open={isDialogOpen}
                  onOpenChange={(open) => {
                    setIsDialogOpen(open)
                    if (!open) {
                      setSelectedNewPath(null)
                    }
                  }}
                >
                  <div />
                </ChangeDataFolderLocation>
              )}
            </>
          }
        />
        <CardItem
          title={t('settings:dataFolder.appLogs', {
            ns: 'settings',
          })}
          description={t('settings:dataFolder.appLogsDesc')}
          className="items-start flex-row gap-y-2"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="p-0"
                onClick={async () => {
                  if (janDataFolder) {
                    try {
                      const logsPath = `${janDataFolder}/logs`
                      await serviceHub.opener().revealItemInDir(logsPath)
                    } catch (error) {
                      console.error('Failed to reveal logs folder:', error)
                    }
                  }
                }}
                title={t('settings:general.revealLogs')}
              >
                <IconFolder size={12} className="text-muted-foreground" />
                <span>{openFileTitle()}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenLogs}
                title={t('settings:dataFolder.appLogs')}
              >
                <IconLogs size={12} className="text-muted-foreground" />
                <span>{t('settings:general.openLogs')}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void exportLogs()}
                disabled={exportingLogs}
                title={t('settings:general.exportLogs')}
              >
                <IconDownload size={12} className="text-muted-foreground" />
                <span>{t('settings:general.exportLogs')}</span>
              </Button>
            </div>
          }
        />
      </Card>

      {/* Detected model locations / scan folders - Desktop only */}
      {IS_TAURI && <LocalModelLocationsCard />}
      <Card>
        <CardItem
          title={t('settings:general.huggingfaceToken', {
            ns: 'settings',
          })}
          description={t('settings:general.huggingfaceTokenDesc', {
            ns: 'settings',
          })}
          actions={
            <div className="flex items-center gap-2">
              <Input
                id="hf-token"
                type="password"
                autoComplete="off"
                aria-label={t('settings:general.huggingfaceToken')}
                value={huggingfaceToken || ''}
                onChange={(e) => setHuggingfaceToken(e.target.value)}
                placeholder={'hf_xxx_xxx'}
                required
              />
              <Button
                variant="outline"
                size="sm"
                disabled={isValidatingToken}
                onClick={async () => {
                  const token = (huggingfaceToken || '').trim()
                  if (!token) {
                    toast.error(t('settings:general.tokenRequired'))
                    return
                  }
                  setIsValidatingToken(true)
                  const controller = new AbortController()
                  const timeoutId = setTimeout(
                    () => controller.abort(),
                    TOKEN_VALIDATION_TIMEOUT_MS
                  )
                  try {
                    const resp = await fetch(
                      'https://huggingface.co/api/whoami-v2',
                      {
                        headers: { Authorization: `Bearer ${token}` },
                        signal: controller.signal,
                      }
                    )
                    if (resp.ok) {
                      const data = await resp.json()
                      toast.success(t('settings:general.tokenValid'), {
                        description: data?.name
                          ? t('settings:general.tokenSignedIn', {
                              name: data.name,
                            })
                          : t('settings:general.tokenValidDesc'),
                      })
                    } else {
                      toast.error(t('settings:general.tokenInvalid'), {
                        description: t('settings:general.tokenInvalidDesc'),
                      })
                    }
                  } catch (e) {
                    const name = (e as { name?: string })?.name
                    if (name === 'AbortError') {
                      toast.error(t('settings:general.tokenTimeout'), {
                        description: t('settings:general.tokenTimeoutDesc'),
                      })
                    } else {
                      toast.error(t('settings:general.tokenFailed'), {
                        description: t('settings:general.tokenFailedDesc'),
                      })
                    }
                  } finally {
                    clearTimeout(timeoutId)
                    setIsValidatingToken(false)
                  }
                }}
              >
                {t('settings:general.verifyToken')}
              </Button>
            </div>
          }
        />
      </Card>
    </>
  )
}
