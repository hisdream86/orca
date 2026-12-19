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
      'orca slack-intake set [--bot <name>] [--kinds <mention,thread-reply,dm>] [--interval <seconds>] [--schedule <windows>|off] [--schedule-default <interval>] [--timezone <IANA>] [--holidays kr|none] [--max-age <hours>] [--exclude <U...,U...>] [--relay-bots <B...,B...>] [--add-relay-bot <B...>] [--remove-relay-bot <B...>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'kinds',
      'interval',
      'schedule',
      'schedule-default',
      'timezone',
      'holidays',
      'max-age',
      'exclude',
      'relay-bots',
      'add-relay-bot',
      'remove-relay-bot'
    ],
    notes: [
      '--interval is the fixed interval, used while no schedule is set.',
      '--schedule sets time windows with their own interval, as "<days> <HH:MM>-<HH:MM> <interval>", several separated by ";". Days: Mon-Fri, 1-5 (1 = Monday), Sat,Sun, weekdays, weekends, daily. Intervals: 60s, 10m, 1h (30s to 1h). A window ends after it starts on the same day. "--schedule off" removes the schedule and goes back to --interval.',
      "--schedule-default is the interval outside the windows and all day on holidays (default: the fixed interval). --timezone is the IANA zone the windows are read in (default: this host's timezone, else UTC). --holidays kr treats Korean public holidays, from Google's public holiday calendar fetched once a day, like time outside the windows; none (default) turns that off.",
      "Each schedule flag changes only its own part; a first schedule starts from this host's timezone, the fixed interval, no windows and no holidays. The poller wakes at a window boundary when it comes before the next poll.",
      '--bot names the Orca bot on this runtime that gets each message (as `orca bot list` prints it; default Taskcatcher). If it does not exist, messages wait and are retried, then skipped after 5 failed attempts.',
      '--kinds replaces which kinds are detected: mention, thread-reply, dm (default all three); pass "" to detect none.',
      '--exclude replaces the list of Slack user ids whose messages are ignored, such as a notification bot (default none); pass "" to clear it.',
      '--add-relay-bot and --remove-relay-bot change the list of relay bots: bots (bot_id, B...) that post people\'s messages for them, such as a translation app. A relay bot\'s message counts as the person it posts as, so it is handed off like theirs. --relay-bots replaces the whole list; pass "" to clear it. Each takes one id or several separated by commas. Status lists them; a skipped "bot message (B..., posts as <name>)" names a candidate.'
    ],
    examples: [
      'orca slack-intake set --bot Taskcatcher --interval 60 --max-age 24',
      'orca slack-intake set --kinds mention,dm',
      "orca slack-intake set --schedule 'Mon-Fri 08:00-20:00 60s' --schedule-default 10m --timezone America/New_York",
      "orca slack-intake set --schedule 'Mon-Fri 08:00-12:00 60s; Mon-Fri 13:00-20:00 2m'",
      'orca slack-intake set --timezone Asia/Seoul --holidays kr',
      'orca slack-intake set --exclude U0123456789',
      'orca slack-intake set --add-relay-bot B0123456789',
      'orca slack-intake set --remove-relay-bot B0123456789',
      'orca slack-intake set --schedule off'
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
      'Needs the search:read, channels:history, groups:history, im:history, mpim:history, im:read, mpim:read and users:read scopes. Orca never posts or reacts in Slack.'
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
    summary: 'Poll Slack now instead of waiting for the next interval or schedule window',
    usage: 'orca slack-intake poll [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Only the process running the poller can poll; a rate-limit backoff still applies.']
  }
]

const FLAG_HELP: Record<string, string> = {
  bot: '--bot <name>           Orca bot that gets each message (default Taskcatcher)',
  kinds: '--kinds <list>         mention,thread-reply,dm (default all three)',
  interval: '--interval <seconds>   Seconds between polls without a schedule (30-3600, default 60)',
  schedule:
    "--schedule <windows>   '<days> <HH:MM>-<HH:MM> <interval>[; ...]', or off to remove the schedule",
  'schedule-default': '--schedule-default <interval>  Interval outside the windows and on holidays',
  timezone: '--timezone <IANA>      Zone the schedule is read in (default: this host, else UTC)',
  holidays:
    '--holidays kr|none     kr: Korean public holidays poll at the default interval (default none)',
  'max-age': '--max-age <hours>      Never hand off messages older than this (default 24)',
  exclude: '--exclude <U...,U...>  Slack user ids whose messages are ignored (default none)',
  'relay-bots':
    '--relay-bots <B...,B...>  Replace the relay bots, whose messages count as the person',
  'add-relay-bot': '--add-relay-bot <B...>  Add relay bots (bot_id) to the list',
  'remove-relay-bot': '--remove-relay-bot <B...>  Remove relay bots from the list'
}

export function forkSlackIntakeFlagHelp(command: string, flag: string): string | undefined {
  return command.startsWith('slack-intake ') ? FLAG_HELP[flag] : undefined
}
