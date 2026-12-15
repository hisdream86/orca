import { createInstance } from 'i18next'
import { describe, expect, it } from 'vitest'
import { forkBrandingPostProcessor, setForkUiBrandingEnabled } from './fork-ui-copy'

const COPY: [string, string][] = [
  ['Restart Orca to finish.', 'Restart Orcastra to finish.'],
  ["Orca's terminals and non-Orca worktrees", "Orcastra's terminals and non-Orcastra worktrees"],
  ['{{title}} — Orca', '{{title}} — Orcastra'],
  ['Orca를 다시 시작하세요', 'Orcastra를 다시 시작하세요'],
  // Official services keep their names.
  ['Sign in to Orca Cloud or Orca Relay', 'Sign in to Orca Cloud or Orca Relay'],
  ['Show Orca Mobile Button', 'Show Orca Mobile Button'],
  ['Delete your Orca account?', 'Delete your Orca account?'],
  ['Orca 계정을 삭제할까요?', 'Orca 계정을 삭제할까요?'],
  ['Dein Orca-Konto löschen?', 'Dein Orca-Konto löschen?'],
  ['Supprimer votre compte Orca ?', 'Supprimer votre compte Orca ?'],
  // Paths, handles, bundles and URLs are not copy.
  ['Mention @Orca in a channel', 'Mention @Orca in a channel'],
  ['/Applications/Orca.app and ~/Orca/logs', '/Applications/Orca.app and ~/Orca/logs'],
  ['orca://pair and https://orca.dev', 'orca://pair and https://orca.dev']
]

describe('forkBrandingPostProcessor', () => {
  setForkUiBrandingEnabled(true)
  const i18n = createInstance()
  i18n.use(forkBrandingPostProcessor)
  void i18n.init({
    lng: 'en',
    resources: { en: { translation: {} } },
    interpolation: { escapeValue: false },
    postProcess: [forkBrandingPostProcessor.name]
  })

  it('names this app Orcastra and leaves official names, paths and links alone', () => {
    for (const [template, expected] of COPY) {
      expect(i18n.t('missing', { defaultValue: template })).toBe(expected)
    }
  })

  it('passes interpolated values through verbatim', () => {
    expect(
      i18n.t('missing', { defaultValue: 'Orca could not open {{repo}}', repo: 'Orca Notes' })
    ).toBe('Orcastra could not open Orca Notes')
  })
})
