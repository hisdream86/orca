import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import { getRequiredStringFlag } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import { getDefaultUserDataPath } from '../../runtime/profile/metadata'
import type { SlackCardSettings } from '../../../shared/fork/slack/slack-card-settings'
import {
  readSlackCardSettings,
  updateSlackCardSettings
} from '../../../shared/fork/slack/slack-card-settings-store'

/** The card's latest-thread switch lives beside the team IDs; a running app picks up writes at once. */

function print(context: HandlerContext, settings: SlackCardSettings): void {
  if (context.json) {
    console.log(JSON.stringify({ ok: true, result: { slackCardSettings: settings } }, null, 2))
    return
  }
  console.log(`showThreadsOnCards\t${settings.showThreadsOnCards ? 'on' : 'off'}`)
}

function requestedState(context: HandlerContext): boolean {
  const value = getRequiredStringFlag(context.flags, 'state').trim().toLowerCase()
  if (value === 'on' || value === 'true') {
    return true
  }
  if (value === 'off' || value === 'false') {
    return false
  }
  throw new RuntimeClientError('invalid_argument', 'Pass on or off.')
}

export const SLACK_ROWS_HANDLERS: Record<string, CommandHandler> = {
  'reference slack-rows get': async (context) => {
    print(context, await readSlackCardSettings(getDefaultUserDataPath()))
  },
  'reference slack-rows set': async (context) => {
    const showThreadsOnCards = requestedState(context)
    print(context, await updateSlackCardSettings(getDefaultUserDataPath(), { showThreadsOnCards }))
  }
}
