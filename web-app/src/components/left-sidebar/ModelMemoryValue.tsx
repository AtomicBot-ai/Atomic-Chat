import { createContext, useContext, type ReactNode } from 'react'
import type { ModelProcessMemory } from '@/services/hardware/types'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n/react-i18next-compat'

const ModelMemoryContext = createContext<Record<string, ModelProcessMemory>>({})

export function ModelMemoryProvider({
  readings,
  children,
}: {
  readings: Record<string, ModelProcessMemory>
  children: ReactNode
}) {
  return (
    <ModelMemoryContext.Provider value={readings}>
      {children}
    </ModelMemoryContext.Provider>
  )
}

export function ModelMemoryValue({ modelKey }: { modelKey: string }) {
  const { t } = useTranslation()
  const reading = useContext(ModelMemoryContext)[modelKey]
  const bytes = reading?.bytes
  const gb = 1024 ** 3
  const formatMemory = (bytes: number | undefined) =>
    bytes == null
      ? '—'
      : bytes >= gb
        ? `${(bytes / gb).toFixed(1)} ${t('common:resources.gb')}`
        : `${Math.max(1, Math.round(bytes / 1024 ** 2))} ${t('common:resources.mb')}`
  const value = formatMemory(bytes)
  const label = reading?.shared
    ? t('common:resources.sharedModelMemory', { value })
    : value
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="resource-model-memory"
          data-model-memory={modelKey}
          aria-label={t('common:resources.modelMemoryLabel', { value: label })}
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64 text-pretty">
        {bytes == null
          ? t('common:resources.modelMemoryUnavailable')
          : reading?.shared
            ? t('common:resources.modelMemorySharedHint')
            : t(
                IS_MACOS
                  ? 'common:resources.modelMemoryHint'
                  : 'common:resources.modelResidentHint'
              )}
        {reading?.residentBytes != null && (
          <span className="mt-1 block">
            {t('common:resources.modelResidentMemoryHint', {
              value: formatMemory(reading.residentBytes),
            })}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
