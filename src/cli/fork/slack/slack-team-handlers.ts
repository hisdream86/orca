import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import { getRequiredStringFlag } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import { getDefaultUserDataPath } from '../../runtime/profile/metadata'
import {
  normalizeSlackTeamHost,
  normalizeSlackTeamId,
  type SlackTeamIds
} from '../../../shared/fork/slack/slack-thread-url'
import {
  readSlackTeamIds,
  writeSlackTeamIds
} from '../../../shared/fork/slack/slack-team-ids-store'

/** Team IDs live in a fork file in the profile's userData, read by the app on each Slack open. */

function hostFlag(context: HandlerContext): string {
  const host = normalizeSlackTeamHost(getRequiredStringFlag(context.flags, 'host'))
  if (!host) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass a Slack workspace host such as acme.slack.com.'
    )
  }
  return host
}

function print(context: HandlerContext, teamIds: SlackTeamIds): void {
  if (context.json) {
    console.log(JSON.stringify({ ok: true, result: { slackTeamIds: teamIds } }, null, 2))
    return
  }
  const rows = Object.entries(teamIds).map(([host, team]) => `${host}\t${team}`)
  console.log(rows.join('\n') || 'No Slack team IDs saved.')
}

export const SLACK_TEAM_HANDLERS: Record<string, CommandHandler> = {
  'reference slack-team list': async (context) => {
    print(context, await readSlackTeamIds(getDefaultUserDataPath()))
  },
  'reference slack-team set': async (context) => {
    const host = hostFlag(context)
    const team = normalizeSlackTeamId(getRequiredStringFlag(context.flags, 'team-id'))
    if (!team) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass the workspace team ID, such as T0123ABCD (or an E… enterprise ID).'
      )
    }
    const userData = getDefaultUserDataPath()
    const saved = await readSlackTeamIds(userData)
    print(context, await writeSlackTeamIds(userData, { ...saved, [host]: team }))
  },
  'reference slack-team remove': async (context) => {
    const host = hostFlag(context)
    const userData = getDefaultUserDataPath()
    const rest = Object.entries(await readSlackTeamIds(userData)).filter(([key]) => key !== host)
    print(context, await writeSlackTeamIds(userData, Object.fromEntries(rest)))
  }
}
