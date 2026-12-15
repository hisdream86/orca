import { join } from 'node:path'
import {
  normalizeSlackCardSettings,
  SLACK_CARD_SETTINGS_FILE_NAME,
  validSlackCardSettings,
  type SlackCardSettings
} from './slack-card-settings'
import { readJsonFile, writeJsonFileAtomic } from './slack-json-file'

/** Node only; lives beside fork-slack-team-ids.json in the profile's userData. */
export function slackCardSettingsFilePath(userDataPath: string): string {
  return join(userDataPath, SLACK_CARD_SETTINGS_FILE_NAME)
}

export async function readSlackCardSettings(userDataPath: string): Promise<SlackCardSettings> {
  return normalizeSlackCardSettings(await readJsonFile(slackCardSettingsFilePath(userDataPath)))
}

/** Merges a partial update over the saved file, so future keys survive older writers. */
export async function updateSlackCardSettings(
  userDataPath: string,
  patch: unknown
): Promise<SlackCardSettings> {
  const file = slackCardSettingsFilePath(userDataPath)
  const saved = await readJsonFile(file)
  const base = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const next = normalizeSlackCardSettings({ ...base, ...validSlackCardSettings(patch) })
  await writeJsonFileAtomic(file, { ...base, ...next })
  return next
}
