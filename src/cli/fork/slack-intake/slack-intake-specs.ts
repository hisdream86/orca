import type { CommandSpec } from '../../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../../shared/cli/cli-argument-boundary'

const HOST_NOTE =
  'Runs against the Orca runtime this CLI targets (this computer, or a paired server), which does the polling.'

export const FORK_SLACK_INTAKE_SPECS: CommandSpec[] = [
  {
    path: ['slack-intake', 'status'],
    summary: 'Show Slack intake settings, poller state and which bot chat recent messages went to',
    usage: 'orca slack-intake status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [HOST_NOTE]
  },
  {
    path: ['slack-intake', 'enable'],
    summary: 'Start handing new Slack messages for you to an Orca bot',
    usage: 'orca slack-intake enable [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      HOST_NOTE,
      'Needs a Slack user token first: orca slack-intake token set.',
      'The first poll starts from now; older messages are not replayed.',
      'Each new mention, reply in a thread you took part in, and DM goes to the hand-off bot (default Taskcatcher) on this runtime, as `orca orchestration send --to bot:<name> --type handoff` would send it, one bot chat per Slack thread. The bot decides what to do.'
    ]
  },
  {
    path: ['slack-intake', 'disable'],
    summary: 'Stop polling Slack',
    usage: 'orca slack-intake disable [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['slack-intake', 'set'],
    summary: 'Change Slack intake options',
    usage:
      'orca slack-intake set [--bot <name>] [--kinds <mention,thread-reply,dm>] [--interval <seconds>] [--max-age <hours>] [--exclude <U…,U…>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'kinds', 'interval', 'max-age', 'exclude'],
    notes: [
      '--bot names the Orca bot on this runtime that gets each message (as `orca bot list` prints it; default Taskcatcher). If it does not exist, messages wait and are retried, then skipped after 5 failed attempts.',
      '--kinds replaces which kinds are detected: mention, thread-reply, dm (default all three); pass "" to detect none.',
      '--exclude replaces the list of Slack user ids whose messages are ignored (default U01U66ZPHFG, GitHub notifications); pass "" to clear it.'
    ],
    examples: [
      'orca slack-intake set --bot Taskcatcher --interval 60 --max-age 24',
      'orca slack-intake set --kinds mention,dm'
    ]
  },
  {
    path: ['slack-intake', 'token', 'set'],
    summary: 'Save the Slack user token (xoxp-…) Slack intake reads Slack with, read from stdin',
    usage: 'orca slack-intake token set [--json] < token-file',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Reads the token from stdin so it never lands in shell history or a process list.',
      'Verified with Slack auth.test, which also fills in your Slack user id; sealed with the host’s secret store and never written in plain text.',
      'Needs the search:read, channels:history, groups:history, im:history, mpim:history, im:read and mpim:read scopes. Orca never posts or reacts in Slack.'
    ],
    examples: ['printf %s "$SLACK_USER_TOKEN" | orca slack-intake token set']
  },
  {
    path: ['slack-intake', 'token', 'clear'],
    summary: 'Remove the saved Slack user token',
    usage: 'orca slack-intake token clear [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['slack-intake', 'poll'],
    summary: 'Poll Slack now instead of waiting for the next interval',
    usage: 'orca slack-intake poll [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Only the process running the poller can poll; a rate-limit backoff still applies.']
  }
]

const FLAG_HELP: Record<string, string> = {
  bot: '--bot <name>           Orca bot that gets each message (default Taskcatcher)',
  kinds: '--kinds <list>         mention,thread-reply,dm (default all three)',
  interval: '--interval <seconds>   Seconds between polls (30-3600, default 60)',
  'max-age': '--max-age <hours>      Never hand off messages older than this (default 24)',
  exclude: '--exclude <U…,U…>      Slack user ids whose messages are ignored'
}

export function forkSlackIntakeFlagHelp(command: string, flag: string): string | undefined {
  return command.startsWith('slack-intake ') ? FLAG_HELP[flag] : undefined
}
