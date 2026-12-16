import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  normalizeSlackIntakeHolidayCache,
  type SlackIntakeHolidayCache
} from './slack-intake-holidays'
import { normalizeSlackIntakeSettings, type SlackIntakeSettings } from './slack-intake-settings'
import { normalizeSlackIntakeState, type SlackIntakeState } from './slack-intake-state'

/** Node only. Beside, not inside, Orca's settings so upstream settings stay untouched. */
export function slackIntakeSettingsPath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-intake-settings.json')
}

export function slackIntakeStatePath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-intake-state.json')
}

export function slackIntakeTokenPath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-intake-token.json')
}

export function slackIntakeHolidaysPath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-intake-holidays.json')
}

export function slackIntakeLockPath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-intake.lock')
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** Temp file then rename, so the app, the CLI and the poller never read a half-written file. */
export async function writeFileAtomic(
  file: string,
  contents: string,
  mode?: number
): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, contents, mode === undefined ? undefined : { mode })
  await rename(temp, file)
}

export async function readSlackIntakeSettings(userDataPath: string): Promise<SlackIntakeSettings> {
  return normalizeSlackIntakeSettings(await readJson(slackIntakeSettingsPath(userDataPath)))
}

export async function writeSlackIntakeSettings(
  userDataPath: string,
  settings: unknown
): Promise<SlackIntakeSettings> {
  const next = normalizeSlackIntakeSettings(settings)
  await writeFileAtomic(slackIntakeSettingsPath(userDataPath), `${JSON.stringify(next, null, 2)}\n`)
  return next
}

export async function readSlackIntakeState(userDataPath: string): Promise<SlackIntakeState> {
  return normalizeSlackIntakeState(await readJson(slackIntakeStatePath(userDataPath)))
}

export async function writeSlackIntakeState(
  userDataPath: string,
  state: SlackIntakeState
): Promise<void> {
  await writeFileAtomic(slackIntakeStatePath(userDataPath), `${JSON.stringify(state)}\n`)
}

export async function readSlackIntakeHolidayCache(
  userDataPath: string
): Promise<SlackIntakeHolidayCache> {
  return normalizeSlackIntakeHolidayCache(await readJson(slackIntakeHolidaysPath(userDataPath)))
}

export async function writeSlackIntakeHolidayCache(
  userDataPath: string,
  cache: SlackIntakeHolidayCache
): Promise<void> {
  await writeFileAtomic(slackIntakeHolidaysPath(userDataPath), `${JSON.stringify(cache)}\n`)
}
