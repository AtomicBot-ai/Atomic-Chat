import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useAppTranslation } from '@/i18n'
import { SettingsChoice } from './SettingsChoice'

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'id', label: 'Bahasa' },
  { value: 'pl', label: 'Polski' },
  { value: 'vn', label: 'Tiếng Việt' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'cs', label: 'Čeština' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'ru', label: 'Русский' },
  { value: 'hi', label: 'हिन्दी' },
]

export default function LanguageSwitcher() {
  const { i18n, t } = useAppTranslation()
  const { setCurrentLanguage, currentLanguage } = useGeneralSetting()

  const changeLanguage = async (lng: string) => {
    try {
      await i18n.changeLanguage(lng)
      if (i18n.language === lng) setCurrentLanguage(lng as Language)
    } catch (error) {
      console.error('Failed to load language:', error)
    }
  }

  return (
    <SettingsChoice
      label={t('common:language')}
      options={LANGUAGES}
      value={currentLanguage}
      onChange={changeLanguage}
    />
  )
}
