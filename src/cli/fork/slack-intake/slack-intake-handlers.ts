import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import {
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRequiredStringFlag
} from '../../arguments/flags'
import { readApiKeyFromStdin } from '../../arguments/stdin-api-key'
import { printResult } from '../../output/command-result-output'
import { RuntimeClientError } from '../../runtime/connection/types'
import { FORK_SLACK_INTAKE_RPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import { normalizeSlackChannelKey } from '../../../shared/fork/slack-intake/slack-intake-settings'
import type { SlackIntakeStatus } from '../../../shared/fork/slack-intake/slack-intake-status'

/** `orca slack-intake …` talks to the runtime's fork RPC methods, so it works for a paired server too. */

async function call(context: HandlerContext, method: string, params?: unknown): Promise<void> {
  try {
    const result =
      params === undefined
        ? await context.client.call<SlackIntakeStatus>(method)
        : await context.client.call<SlackIntakeStatus>(method, params)
    printResult(result, context.json, formatStatus)
  } catch (error) {
    if (error instanceof RuntimeClientError && error.code === 'method_not_found') {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'This Orca runtime has no Slack intake. It needs an Orcastra build.'
      )
    }
    throw error
  }
}

function time(ms: number | null): string {
  return ms === null ? 'never' : new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
}

export function formatStatus(status: SlackIntakeStatus): string {
  const { settings, token, state } = status
  const channels = Object.entries(settings.channelProjects)
  const lines = [
    `Slack intake: ${settings.enabled ? 'enabled' : 'disabled'} (poller ${status.poller})`,
    `Owner: ${settings.ownerUserId ?? 'unknown'}${settings.teamUrl ? ` (${settings.teamUrl})` : ''}`,
    `Token: ${token.saved ? `saved, sealed ${token.sealing}` : 'not saved'}${token.sealingNote ? ` (${token.sealingNote})` : ''}`,
    `Interval ${settings.pollIntervalSeconds}s · max age ${settings.maxAgeHours}h · agent ${settings.agent}`,
    `Excluded users: ${settings.excludeUserIds.join(', ') || 'none'}`,
    `Default project: ${settings.defaultProject ?? 'none'}`,
    `Channels: ${channels.map(([channel, project]) => `${channel} -> ${project}`).join(', ') || 'none'}`,
    `Last poll: ${time(state.lastPollAt)} · last success: ${time(state.lastSuccessAt)}`,
    ...(state.lastError ? [`Last error: ${state.lastError}`] : [])
  ]
  if (state.recent.length > 0) {
    lines.push('Recent mentions:')
    for (const outcome of state.recent.slice(0, 20)) {
      const where = outcome.channelName ? `#${outcome.channelName}` : outcome.channelId
      lines.push(
        `  ${time(outcome.at)}  ${where}  ${outcome.action}: ${outcome.detail}${outcome.permalink ? `  ${outcome.permalink}` : ''}`
      )
    }
  }
  return lines.join('\n')
}

function integerFlag(context: HandlerContext, name: string): number | undefined {
  const value = getOptionalStringFlag(context.flags, name)
  if (value === undefined) {
    return undefined
  }
  const number = Number(value)
  if (!Number.isInteger(number) || number <= 0) {
    throw new RuntimeClientError('invalid_argument', `--${name} must be a positive whole number`)
  }
  return number
}

function channelArg(context: HandlerContext): string {
  const channel = normalizeSlackChannelKey(getRequiredStringFlag(context.flags, 'channel'))
  if (!channel) {
    throw new RuntimeClientError('invalid_argument', 'Pass a Slack channel id (C…) or name (#eng).')
  }
  return channel
}

async function currentStatus(context: HandlerContext): Promise<SlackIntakeStatus> {
  return (await context.client.call<SlackIntakeStatus>(FORK_SLACK_INTAKE_RPC.status)).result
}

export const FORK_SLACK_INTAKE_HANDLERS: Record<string, CommandHandler> = {
  'slack-intake status': (context) => call(context, FORK_SLACK_INTAKE_RPC.status),
  'slack-intake enable': (context) =>
    call(context, FORK_SLACK_INTAKE_RPC.configure, { enabled: true }),
  'slack-intake disable': (context) =>
    call(context, FORK_SLACK_INTAKE_RPC.configure, { enabled: false }),
  'slack-intake set': async (context) => {
    const exclude = getOptionalStringFlagAllowingEmpty(context.flags, 'exclude')
    const clearProject = context.flags.get('clear-default-project') === true
    // Main normalizes every field (bounds, ids, agent), so the CLI only forwards what was passed.
    const fields: Record<string, unknown> = {
      pollIntervalSeconds: integerFlag(context, 'interval'),
      maxAgeHours: integerFlag(context, 'max-age'),
      excludeUserIds: exclude
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean),
      defaultProject: clearProject ? null : getOptionalStringFlag(context.flags, 'default-project'),
      agent: getOptionalStringFlag(context.flags, 'agent')
    }
    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined)
    )
    if (Object.keys(patch).length === 0) {
      throw new RuntimeClientError('invalid_argument', 'Pass at least one option to change.')
    }
    await call(context, FORK_SLACK_INTAKE_RPC.configure, patch)
  },
  'slack-intake map': async (context) => {
    const channel = channelArg(context)
    const project = getRequiredStringFlag(context.flags, 'project')
    const { settings } = await currentStatus(context)
    await call(context, FORK_SLACK_INTAKE_RPC.configure, {
      channelProjects: { ...settings.channelProjects, [channel]: project }
    })
  },
  'slack-intake unmap': async (context) => {
    const channel = channelArg(context)
    const { settings } = await currentStatus(context)
    const { [channel]: _removed, ...rest } = settings.channelProjects
    await call(context, FORK_SLACK_INTAKE_RPC.configure, { channelProjects: rest })
  },
  'slack-intake token set': async (context) => {
    const token = await readApiKeyFromStdin({
      name: 'a Slack user token',
      pipeExample: 'printf %s "$SLACK_USER_TOKEN" | orca slack-intake token set',
      maxLength: 500
    })
    await call(context, FORK_SLACK_INTAKE_RPC.setToken, { token })
  },
  'slack-intake token clear': (context) => call(context, FORK_SLACK_INTAKE_RPC.clearToken),
  'slack-intake poll': (context) => call(context, FORK_SLACK_INTAKE_RPC.pollNow)
}
