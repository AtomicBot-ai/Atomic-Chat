import { AppLogo } from '@/components/AppLogo'
import { IconCatalog } from './IconCatalog'
import '@/index.css'
import './review.css'
import { useLayoutEffect, useState } from 'react'
import { ChevronDown, RotateCcw } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TranslationContext } from '@/i18n/context'
import i18n from '@/i18n/setup'
import { fontSizeOptions } from '@/hooks/useInterfaceSettings'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { Samples } from './Samples'

export function initializeReview() {
  useModelProvider.setState({
    selectedProvider: 'mlx',
    selectedModel: {
      id: 'Qwen3.5-4B',
      displayName: 'Qwen3.5 4B',
      capabilities: ['completion'],
      reasoning: { supportsThinking: true },
    } as Model,
  })
  resetEffort()
  i18n.language = 'en'
}

function resetEffort() {
  useGeneralSetting.setState({
    disableReasoning: false,
    reasoningBudget: 'medium',
  })
}
const settings = new URLSearchParams(location.search)
function SamplesPage() {
  const [theme, setTheme] = useState(
    settings.get('theme') === 'dark' ? 'dark' : 'light'
  )
  const [size, setSize] = useState<string>(
    fontSizeOptions.find((s) => s.value === settings.get('size'))?.value ??
      '16px'
  )
  const [revision, reset] = useState(0)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
    root.style.setProperty('--font-size-base', size)
    const url = new URL(location.href)
    url.searchParams.set('theme', theme)
    url.searchParams.set('size', size)
    history.replaceState(history.state, '', url)
  }, [theme, size])
  return (
    <main className="app-shell ds-shell">
      <div className="ds-page">
        <header className="ds-head">
          <div>
            <AppLogo />
            <h1>Component review</h1>
          </div>
          <div className="ds-row">
            <div className="ds-theme" role="group" aria-label="Theme">
              {['light', 'dark'].map((t) => (
                <Button
                  key={t}
                  size="xs"
                  variant="ghost"
                  aria-pressed={theme === t}
                  onClick={() => setTheme(t)}
                >
                  {t === 'light' ? 'Light' : 'Dark'}
                </Button>
              ))}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={'Type size, ' + size}
                >
                  {size}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={size} onValueChange={setSize}>
                  {fontSizeOptions.map((o) => (
                    <DropdownMenuRadioItem key={o.value} value={o.value}>
                      {o.label} · {o.value}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                resetEffort()
                reset((i) => i + 1)
              }}
            >
              <RotateCcw />
              Reset
            </Button>
          </div>
        </header>
        <Samples key={revision} />
        <IconCatalog key={'icons-' + revision} />
      </div>
    </main>
  )
}
export function Review() {
  return (
    <TranslationContext.Provider value={{ i18n, t: i18n.t }}>
      <TooltipProvider>
        <SamplesPage />
      </TooltipProvider>
    </TranslationContext.Provider>
  )
}
