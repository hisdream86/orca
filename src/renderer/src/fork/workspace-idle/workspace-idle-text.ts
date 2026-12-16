import { i18n } from '@/i18n/i18n'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import en from './locales/en.json'
import { brandForkUiCopy } from '../../../../shared/fork/branding/fork-ui-copy'

/** The fork keeps its copy out of upstream's en.json; add `<lang>.json` here to translate it. */
export type WorkspaceIdleTextKey = keyof typeof en

const CATALOGS: Record<string, Partial<Record<WorkspaceIdleTextKey, string>>> = { en }

export function workspaceIdleText(
  key: WorkspaceIdleTextKey,
  values: Record<string, string | number> = {}
): string {
  const language = i18n.language?.split('-')[0] ?? 'en'
  const template = CATALOGS[language]?.[key] ?? en[key]
  return brandForkUiCopy(template).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** Re-renders the caller when the UI language changes. */
export function useWorkspaceIdleText(): typeof workspaceIdleText {
  useUiLanguageRevision()
  return workspaceIdleText
}
