import { i18n } from '@/i18n/i18n'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import en from './locales/en.json'
import { brandForkUiCopy } from '../../../../shared/fork/branding/fork-ui-copy'
import type { SignInForwardState } from '../../../../shared/fork/coder-tunnel/sign-in-forward-ports'

/** The fork keeps its copy out of upstream's en.json; add `<lang>.json` here to translate it. */
export type CoderTunnelTextKey = keyof typeof en

const CATALOGS: Record<string, Partial<Record<CoderTunnelTextKey, string>>> = { en }

export function coderTunnelText(
  key: CoderTunnelTextKey,
  values: Record<string, string | number> = {}
): string {
  const language = i18n.language?.split('-')[0] ?? 'en'
  const template = CATALOGS[language]?.[key] ?? en[key]
  return brandForkUiCopy(template).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** Re-renders the caller when the UI language changes. */
export function useCoderTunnelText(): typeof coderTunnelText {
  useUiLanguageRevision()
  return coderTunnelText
}

/** `52125, 52130 (in use on this computer)` for the pod ports now open, or null when none are. */
export function signInPortsText(
  text: typeof coderTunnelText,
  state: SignInForwardState | null | undefined
): string | null {
  if (!state || state.ports.length === 0) {
    return null
  }
  return state.ports
    .map(({ port, phase }) =>
      phase === 'forwarding'
        ? String(port)
        : text(phase === 'in-use' ? 'signInInUse' : 'signInRetrying', { port })
    )
    .join(', ')
}
