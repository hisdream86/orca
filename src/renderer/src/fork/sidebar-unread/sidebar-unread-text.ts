import { i18n } from '@/i18n/i18n'
import en from './locales/en.json'
import { brandForkUiCopy } from '../../../../shared/fork/branding/fork-ui-copy'

/** The fork keeps its copy out of upstream's en.json; add `<lang>.json` here to translate it. */
export type SidebarUnreadTextKey = keyof typeof en

const CATALOGS: Record<string, Partial<Record<SidebarUnreadTextKey, string>>> = { en }

export function sidebarUnreadText(
  key: SidebarUnreadTextKey,
  values: Record<string, string | number> = {}
): string {
  const language = i18n.language?.split('-')[0] ?? 'en'
  const template = CATALOGS[language]?.[key] ?? en[key]
  return brandForkUiCopy(template).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}
