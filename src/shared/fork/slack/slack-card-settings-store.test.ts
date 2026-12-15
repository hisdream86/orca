import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  readSlackCardSettings,
  slackCardSettingsFilePath,
  updateSlackCardSettings
} from './slack-card-settings-store'

const dirs: string[] = []
const tempUserData = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'fork-slack-settings-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('defaults to on, keeps unknown keys, and round-trips a change', async () => {
  const userData = await tempUserData()
  expect(await readSlackCardSettings(userData)).toEqual({ showThreadsOnCards: true })
  await writeFile(slackCardSettingsFilePath(userData), '{ not json')
  expect(await readSlackCardSettings(userData)).toEqual({ showThreadsOnCards: true })

  await writeFile(slackCardSettingsFilePath(userData), '{"futureKey":1}')
  expect(await updateSlackCardSettings(userData, { showThreadsOnCards: false })).toEqual({
    showThreadsOnCards: false
  })
  expect(JSON.parse(await readFile(slackCardSettingsFilePath(userData), 'utf8'))).toEqual({
    futureKey: 1,
    showThreadsOnCards: false
  })
  // A malformed patch leaves the saved value alone.
  expect(await updateSlackCardSettings(userData, { showThreadsOnCards: 'no' })).toEqual({
    showThreadsOnCards: false
  })
})
