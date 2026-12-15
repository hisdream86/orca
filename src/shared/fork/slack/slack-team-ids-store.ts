import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalizeSlackTeamIds, type SlackTeamIds } from './slack-thread-url'

/** Node only. Kept beside, not inside, Orca's settings so upstream settings stay untouched. */
export function slackTeamIdsFilePath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-team-ids.json')
}

export async function readSlackTeamIds(userDataPath: string): Promise<SlackTeamIds> {
  try {
    return normalizeSlackTeamIds(
      JSON.parse(await readFile(slackTeamIdsFilePath(userDataPath), 'utf8'))
    )
  } catch {
    return {}
  }
}

export async function writeSlackTeamIds(
  userDataPath: string,
  teamIds: unknown
): Promise<SlackTeamIds> {
  const next = normalizeSlackTeamIds(teamIds)
  const file = slackTeamIdsFilePath(userDataPath)
  await mkdir(dirname(file), { recursive: true })
  // Rename is atomic, so the app and the CLI never read a half-written file.
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`)
  await rename(temp, file)
  return next
}
