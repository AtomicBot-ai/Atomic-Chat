import { useState } from 'react'
import { Cpu } from '@/components/icons/setup'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatBytes, getProviderTitle } from '@/lib/utils'
import { friendlyBackendLabel } from '@/lib/backendLabel'
import type { EngineOption } from '@/lib/onboarding/engines'
import type { SetupSelection } from './SetupContext'

export function SetupEnginePicker({
  selection,
  start,
}: {
  selection: SetupSelection
  start: (engine: EngineOption) => void
}) {
  const { t } = useTranslation()
  const { choice, engines } = selection
  const [picked, setPicked] = useState(engines[0])
  return (
    <>
      <h1 tabIndex={-1}>{t('onboarding:engine.title')}</h1>
      <p className="ob-lead">{choice.title}</p>
      <div className="ob-model-list">
        {engines.map((engine, index) => (
          <button
            type="button"
            className="ob-model"
            key={engine.id + ':' + engine.description}
            aria-pressed={picked === engine}
            onClick={() => setPicked(engine)}
          >
            <span className="ob-model-icon">
              <Cpu size={20} />
            </span>
            <span className="ob-model-text">
              <strong>{getProviderTitle(engine.id)}</strong>
              <small>
                {[
                  index === 0 && t('onboarding:recommendedEngine'),
                  engine.description === 'gpu' &&
                    engine.install &&
                    friendlyBackendLabel(engine.install),
                  engine.id === 'llamacpp-upstream' &&
                    engine.description === 'bundled' &&
                    t('onboarding:engine.keepBundled'),
                  engine.install && t('onboarding:engine.needsInstall'),
                  engine.downloadBytes && formatBytes(engine.downloadBytes),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <i className="ob-radio" aria-hidden="true" />
          </button>
        ))}
      </div>
      <button
        type="button"
        className="ob-primary ob-start"
        onClick={() => start(picked)}
      >
        {t(
          choice.source === 'download' || picked.install
            ? 'hub:download'
            : 'hub:useModel'
        )}
      </button>
    </>
  )
}
