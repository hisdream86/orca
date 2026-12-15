import type { PostProcessorModule } from 'i18next'
import { FORK_APP_NAME } from './branding'

// "Orca" as a standalone word: not part of a path, URL, handle (@Orca), identifier or Orca.app.
const APP_NAME_PATTERN = /(?<![A-Za-z0-9_@/\\.:~])Orca(?![A-Za-z0-9_/\\@]|\.[A-Za-z0-9])/g

// Official services and products Orcastra connects to keep their names, in every catalog language.
const OFFICIAL_NAME_AFTER =
  /^[\s -]*(?:Cloud|Relay|Mobile|Bots?\b|Space\b|Dark\b|Light\b|IDE\b|AppImage|Computer Use|Menu Bar|Agents\.app|[Aa]ccounts?\b|계정|アカウント|账户|账号|帳戶|帳號|Konto|hesab)/
const OFFICIAL_NAME_BEFORE =
  /(?:\b(?:compte|comptes|cuenta de|cuenta|conta do|conta da|conta|account)|аккаунт|аккаунта|учётная запись|учётной записи|Учётная запись)[\s ]+$/i

/** Rewrites UI copy that names this app ("Orca") to Orcastra; official service names stay. */
export function brandForkUiCopy(text: string): string {
  if (!text.includes('Orca')) {
    return text
  }
  return text.replace(APP_NAME_PATTERN, (match, offset: number, whole: string) => {
    const after = whole.slice(offset + match.length, offset + match.length + 24)
    const before = whole.slice(Math.max(0, offset - 24), offset)
    return OFFICIAL_NAME_AFTER.test(after) || OFFICIAL_NAME_BEFORE.test(before)
      ? match
      : FORK_APP_NAME
  })
}

// Interpolated values (repo names, paths, errors) are data, not copy: they pass through verbatim.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function interpolatedValues(options: unknown): string[] {
  if (!isRecord(options)) {
    return []
  }
  const source = isRecord(options.replace) ? options.replace : options
  return Object.entries(source)
    .filter(
      (entry): entry is [string, string] =>
        !entry[0].startsWith('defaultValue') &&
        typeof entry[1] === 'string' &&
        entry[1].includes('Orca')
    )
    .map(([, value]) => value)
    .sort((a, b) => b.length - a.length)
}

// Private-use code point: never in catalog copy, and not a word character the brand rule matches.
const HOLD = '\ue000'
const HELD_PATTERN = new RegExp(`${HOLD}(\\d+)${HOLD}`, 'g')

/** Brands a translated string without touching the values interpolated into it. */
export function brandForkTranslation(value: string, options?: unknown): string {
  const values = interpolatedValues(options)
  if (values.length === 0) {
    return brandForkUiCopy(value)
  }
  const held: string[] = []
  let masked = value
  for (const raw of values) {
    masked = masked.split(raw).join(`${HOLD}${held.length}${HOLD}`)
    held.push(raw)
  }
  return brandForkUiCopy(masked).replace(HELD_PATTERN, (_m, i: string) => held[Number(i)])
}

// Off under Vitest so upstream tests keep asserting upstream copy; fork-ui-copy.test.ts turns it on.
let brandingEnabled = !(typeof process !== 'undefined' && process.env?.VITEST)

export function setForkUiBrandingEnabled(enabled: boolean): void {
  brandingEnabled = enabled
}

/** i18next post-processor: every t(), Trans and translate() result passes through it. */
export const forkBrandingPostProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: 'forkBranding',
  // i18next also hands objects through here (returnObjects); only strings are copy.
  process: (value: string, _key, options) =>
    brandingEnabled && typeof value === 'string' ? brandForkTranslation(value, options) : value
}
