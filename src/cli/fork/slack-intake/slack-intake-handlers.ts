import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import { getOptionalStringFlag, getOptionalStringFlagAllowingEmpty } from '../../arguments/flags'
import { readApiKeyFromStdin } from '../../arguments/stdin-api-key'
import { printResult } from '../../output/command-result-output'
import { RuntimeClientError } from '../../runtime/connection/types'
import { FORK_SLACK_INTAKE_RPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import {
  isSlackIntakeKind,
  normalizeSlackBotId,
  SLACK_INTAKE_KINDS
} from '../../../shared/fork/slack-intake/slack-intake-settings'
import {
  canonicalTimezone,
  type SlackIntakeSchedule
} from '../../../shared/fork/slack-intake/slack-intake-schedule'
import {
  parseSlackIntakeInterval,
  parseSlackIntakeWindows
} from '../../../shared/fork/slack-intake/slack-intake-schedule-syntax'
import {
  slackIntakeArchiveFailing,
  slackIntakeOutcomeLine,
  slackIntakePlanLines,
  slackIntakeRecentHeader,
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

function utc(ms: number): string {
  return `${time(ms).slice(0, 16)} UTC`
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
    ...slackIntakePlanLines(status, utc),
    `Max age ${settings.maxAgeHours}h`,
    `Excluded users: ${settings.excludeUserIds.join(', ') || 'none'}`,
    `Relay bots: ${settings.relayBotIds?.join(', ') || 'none'}`,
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
    lines.push(slackIntakeRecentHeader(state.recent))
    for (const outcome of state.recent.slice(0, 20)) {
      lines.push(slackIntakeOutcomeLine(outcome, time))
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

/** A comma list of bot ids (B...); "" is an empty list. Unknown shapes fail rather than vanish. */
function botIdsFlag(context: HandlerContext, name: string): string[] | undefined {
  const value = getOptionalStringFlagAllowingEmpty(context.flags, name)
  const ids = value
    ?.split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  const bad = ids?.filter((id) => !normalizeSlackBotId(id)) ?? []
  if (bad.length > 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--${name}: ${bad.join(', ')} is not a Slack bot id (B followed by letters and digits).`
    )
  }
  return ids
}

function invalid(error: unknown): RuntimeClientError {
  return new RuntimeClientError(
    'invalid_argument',
    error instanceof Error ? error.message : String(error)
  )
}

/** `--schedule off` clears; any other schedule flag changes only the fields it names. */
function scheduleFlags(context: HandlerContext): Partial<SlackIntakeSchedule> | null | undefined {
  const windows = getOptionalStringFlagAllowingEmpty(context.flags, 'schedule')
  const fallback = getOptionalStringFlag(context.flags, 'schedule-default')
  const timezone = getOptionalStringFlag(context.flags, 'timezone')
  const holidays = getOptionalStringFlag(context.flags, 'holidays')
  if (windows?.trim().toLowerCase() === 'off') {
    if (fallback !== undefined || timezone !== undefined || holidays !== undefined) {
      throw invalid(new Error('--schedule off removes the schedule; pass no other schedule flags.'))
    }
    return null
  }
  const fields: Partial<SlackIntakeSchedule> = {}
  try {
    if (windows !== undefined) {
      fields.windows = parseSlackIntakeWindows(windows)
    }
    if (fallback !== undefined) {
      fields.defaultIntervalSeconds = parseSlackIntakeInterval(fallback)
    }
  } catch (error) {
    throw invalid(error)
  }
  if (timezone !== undefined) {
    const zone = canonicalTimezone(timezone)
    if (!zone) {
      throw invalid(
        new Error(`Unknown timezone "${timezone}"; use an IANA name like Europe/Berlin.`)
      )
    }
    fields.timezone = zone
  }
  if (holidays !== undefined) {
    if (holidays !== 'kr' && holidays !== 'none') {
      throw invalid(new Error('--holidays must be kr or none.'))
    }
    fields.holidays = holidays
  }
  return Object.keys(fields).length > 0 ? fields : undefined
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
      schedule: scheduleFlags(context),
      excludeUserIds: exclude
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean),
      relayBotIds: botIdsFlag(context, 'relay-bots'),
      addRelayBotIds: botIdsFlag(context, 'add-relay-bot'),
      removeRelayBotIds: botIdsFlag(context, 'remove-relay-bot')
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
