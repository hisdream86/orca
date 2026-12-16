import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import { getOptionalStringFlag, getOptionalStringFlagAllowingEmpty } from '../../arguments/flags'
import { readApiKeyFromStdin } from '../../arguments/stdin-api-key'
import { printResult } from '../../output/command-result-output'
import { RuntimeClientError } from '../../runtime/connection/types'
import { FORK_SLACK_INTAKE_RPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import {
  isSlackIntakeKind,
  SLACK_INTAKE_KINDS
} from '../../../shared/fork/slack-intake/slack-intake-settings'
import {
  slackIntakeArchiveFailing,
  slackIntakeUnreadableChannels,
  type SlackIntakeStatus
} from '../../../shared/fork/slack-intake/slack-intake-status'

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

function archiveLines(status: SlackIntakeStatus): string[] {
  const archive = status.state.archive
  if (!archive) {
    return []
  }
  const n = archive.archivedCount
  const lines = [
    `Archive: ${n} chat${n === 1 ? '' : 's'} archived and cleaned up${archive.lastArchivedAt === null ? '' : `, last at ${time(archive.lastArchivedAt)}`} · last sweep ${time(archive.lastSweepAt)}`,
    `Archive folder: ${archive.folder} (chats quiet 3 days; files kept 90 days)`
  ]
  const failing = slackIntakeArchiveFailing(archive)
  if (failing.count > 0) {
    lines.push(
      `Archive failing for ${failing.count} chat${failing.count === 1 ? '' : 's'}, kept and retried each hour: ${failing.error}`
    )
  }
  return lines
}

export function formatStatus(status: SlackIntakeStatus): string {
  const { settings, token, state } = status
  const unreadable = slackIntakeUnreadableChannels(status).length
  const lines = [
    `Slack intake: ${settings.enabled ? 'enabled' : 'disabled'} (poller ${status.poller})`,
    `Owner: ${settings.ownerUserId ?? 'unknown'}${settings.teamUrl ? ` (${settings.teamUrl})` : ''}`,
    `Token: ${token.saved ? `saved, sealed ${token.sealing}` : 'not saved'}${token.sealingNote ? ` (${token.sealingNote})` : ''}`,
    `Hand-off bot: ${settings.handoffBot} · kinds: ${settings.kinds.join(', ') || 'none'}`,
    `Interval ${settings.pollIntervalSeconds}s · max age ${settings.maxAgeHours}h`,
    `Excluded users: ${settings.excludeUserIds.join(', ') || 'none'}`,
    `Last poll: ${time(state.lastPollAt)} · last success: ${time(state.lastSuccessAt)}`,
    ...(state.lastError ? [`Last error: ${state.lastError}`] : []),
    ...(unreadable > 0
      ? [
          `${unreadable} unreadable channel${unreadable === 1 ? '' : 's'} skipped (retried after 7 days; ids in --json)`
        ]
      : []),
    ...archiveLines(status)
  ]
  if (state.recent.length > 0) {
    lines.push('Recent messages:')
    for (const outcome of state.recent.slice(0, 20)) {
      const where = outcome.channelName ? `#${outcome.channelName}` : outcome.channelId
      lines.push(
        `  ${time(outcome.at)}  ${outcome.kind}  ${where}  ${outcome.action}: ${outcome.detail}${outcome.permalink ? `  ${outcome.permalink}` : ''}`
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

function kindsFlag(context: HandlerContext): string[] | undefined {
  const value = getOptionalStringFlagAllowingEmpty(context.flags, 'kinds')
  if (value === undefined) {
    return undefined
  }
  const kinds = value
    .split(',')
    .map((kind) => kind.trim())
    .filter(Boolean)
  const unknown = kinds.filter((kind) => !isSlackIntakeKind(kind))
  if (unknown.length > 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown kind ${unknown.join(', ')}; pick from ${SLACK_INTAKE_KINDS.join(', ')}.`
    )
  }
  return kinds
}

export const FORK_SLACK_INTAKE_HANDLERS: Record<string, CommandHandler> = {
  'slack-intake status': (context) => call(context, FORK_SLACK_INTAKE_RPC.status),
  'slack-intake enable': (context) =>
    call(context, FORK_SLACK_INTAKE_RPC.configure, { enabled: true }),
  'slack-intake disable': (context) =>
    call(context, FORK_SLACK_INTAKE_RPC.configure, { enabled: false }),
  'slack-intake set': async (context) => {
    const exclude = getOptionalStringFlagAllowingEmpty(context.flags, 'exclude')
    // The runtime normalizes every field (bounds, ids, bot name), so the CLI only forwards what was passed.
    const fields: Record<string, unknown> = {
      handoffBot: getOptionalStringFlag(context.flags, 'bot'),
      kinds: kindsFlag(context),
      pollIntervalSeconds: integerFlag(context, 'interval'),
      maxAgeHours: integerFlag(context, 'max-age'),
      excludeUserIds: exclude
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    }
    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined)
    )
    if (Object.keys(patch).length === 0) {
      throw new RuntimeClientError('invalid_argument', 'Pass at least one option to change.')
    }
    await call(context, FORK_SLACK_INTAKE_RPC.configure, patch)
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
