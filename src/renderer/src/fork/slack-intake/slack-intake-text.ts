import { i18n } from '@/i18n/i18n'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import en from './locales/en.json'
import { brandForkUiCopy } from '../../../../shared/fork/branding/fork-ui-copy'

/** The fork keeps its copy out of upstream's en.json; add `<lang>.json` here to translate it. */
export type SlackIntakeTextKey = keyof typeof en

const CATALOGS: Record<string, Partial<Record<SlackIntakeTextKey, string>>> = { en }

export function slackIntakeText(
  key: SlackIntakeTextKey,
  values: Record<string, string | number> = {}
): string {
  const language = i18n.language?.split('-')[0] ?? 'en'
  const template = CATALOGS[language]?.[key] ?? en[key]
  // Brand the fork's own copy ("Orca" -> Orcastra) before values go in, as i18n does for upstream's.
  return brandForkUiCopy(template).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** Re-renders the caller when the UI language changes. */
export function useSlackIntakeText(): typeof slackIntakeText {
  useUiLanguageRevision()
  return slackIntakeText
}
