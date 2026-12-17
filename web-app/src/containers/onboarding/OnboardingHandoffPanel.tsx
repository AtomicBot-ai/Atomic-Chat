import { CORNER_ORDER, CornerSlot } from '@/containers/corner/cornerStack'
import { useOnboardingModelReminder } from '@/hooks/useOnboardingModelReminder'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useOnboardingStore } from '@/stores/onboarding-store'
import {
  activeUpdateBannerSlot,
  useUpdateBannerSlots,
} from '@/stores/update-banner-store'

import { FastFlowLmPreparation } from '@/containers/fastflowlm/FastFlowLmPreparation'
import { installOnboardingEngine } from '@/lib/onboarding/install-engine'
import { getProviderTitle } from '@/lib/utils'
import { DownloadStrip } from './DownloadStrip'
// First: the root layout loads this panel ahead of `index.css`, and
// `handoff.css` opens with the app's layer order.
import './handoff.css'
import './onboarding.css'

/**
 * The run after a handoff to the chat: the setup screen's strip, floating
 * bottom-right over the app, with a way to dismiss it. `OnboardingRuntime`
 * decides when it shows: not while a download is under way, which the
 * download panel lists, but for one that was interrupted, with Retry.
 *
 * The ready message yields the corner to an update banner or model reminder.
 * An interrupted download keeps its Retry action visible.
 */
export function OnboardingHandoffPanel({
  yieldsCorner = false,
}: {
  yieldsCorner?: boolean
}) {
  const { t } = useTranslation()
  const setup = useOnboardingStore((state) => state.engineSetup)
  const failed = setup && setup.status !== 'running'
  const updateBanner = useUpdateBannerSlots(
    (state) => activeUpdateBannerSlot(state.claimed) !== null
  )
  const { showOnboardingModelReminder } = useOnboardingModelReminder()

  if (yieldsCorner && (updateBanner || showOnboardingModelReminder)) {
    return null
  }

  return (
    <CornerSlot order={CORNER_ORDER.handoff}>
      <section
        className="ob-handoff"
        aria-label={t('onboarding-handoff:panel.label')}
        data-testid="onboarding-handoff"
      >
        {failed ? (
          <section className="ob-download has-error" role="alert">
            <div className="ob-download-row">
              <div>
                <strong>{getProviderTitle(setup.option.id)}</strong>
                <span title={setup.error}>
                  {setup.error || t('onboarding:engine.installFailed')}
                </span>
              </div>
              <button
                type="button"
                className="ob-text"
                onClick={() => void installOnboardingEngine(setup.option, t)}
              >
                {t('onboarding-handoff:retry')}
              </button>
            </div>
            {setup.status === 'environment' && <FastFlowLmPreparation />}
          </section>
        ) : (
          <DownloadStrip />
        )}
        <div className="ob-handoff-links">
          <button
            type="button"
            className="ob-text"
            data-testid="onboarding-handoff-dismiss"
            onClick={() => {
              if (failed) {
                useOnboardingStore.setState({
                  engineSetup: null,
                  choice: null,
                  panelDismissed: true,
                })
              } else useOnboardingStore.getState().dismissPanel()
            }}
          >
            {t('onboarding-handoff:panel.dismiss')}
          </button>
        </div>
      </section>
    </CornerSlot>
  )
}
