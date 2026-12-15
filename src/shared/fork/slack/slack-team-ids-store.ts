import { join } from 'node:path'
import { normalizeSlackTeamIds, type SlackTeamIds } from './slack-thread-url'
import { readJsonFile, writeJsonFileAtomic } from './slack-json-file'

/** Node only. Kept beside, not inside, Orca's settings so upstream settings stay untouched. */
export function slackTeamIdsFilePath(userDataPath: string): string {
  return join(userDataPath, 'fork-slack-team-ids.json')
}

export async function readSlackTeamIds(userDataPath: string): Promise<SlackTeamIds> {
  return normalizeSlackTeamIds(await readJsonFile(slackTeamIdsFilePath(userDataPath)))
}

export async function writeSlackTeamIds(
  userDataPath: string,
  teamIds: unknown
): Promise<SlackTeamIds> {
  const next = normalizeSlackTeamIds(teamIds)
  await writeJsonFileAtomic(slackTeamIdsFilePath(userDataPath), next)
  return next
}
