import { useEffect, useRef, useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useFeatureDiscovery } from '@/stores/feature-discovery'

/** Remember the first visible agent tab, including on an existing profile. */
export function AgentDiscoveryMark() {
  const state = useFeatureDiscovery()
  const ref = useRef<HTMLSpanElement>(null)
  const [accent, setAccent] = useState(false)
  const firstAgent = !state.agentShown
  const visible = !state.hidden && !state.visited.includes('agent')
  useEffect(() => {
    if (!firstAgent || !visible || !ref.current) return
    const show = () => {
      if (useFeatureDiscovery.getState().agentShown) return
      setAccent(true)
      useFeatureDiscovery.getState().markAgentShown()
    }
    if (typeof IntersectionObserver === 'undefined') {
      show()
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) show()
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [firstAgent, visible])

  useEffect(() => {
    if (!accent) return
    const timer = setTimeout(() => setAccent(false), 6000)
    return () => clearTimeout(timer)
  }, [accent])
  const { t } = useTranslation()
  if (!visible) return null
  return (
    <span
      ref={ref}
      className="pointer-events-none absolute right-1.5 top-1/2 inline-flex size-1.5 -translate-y-1/2"
      data-feature-mark="agent"
    >
      {accent && (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full bg-teal-500 motion-safe:animate-ping"
        />
      )}
      <span
        aria-hidden
        className="size-full rounded-full bg-teal-600 dark:bg-teal-300"
      />
      <span className="sr-only">{t('onboarding:discovery.marker')}</span>
    </span>
  )
}
