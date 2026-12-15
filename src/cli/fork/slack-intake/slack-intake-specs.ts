import type { CommandSpec } from '../../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../../shared/cli/cli-argument-boundary'

const HOST_NOTE =
  'Runs against the Orca runtime this CLI targets (this computer, or a paired server), which does the polling.'

export const FORK_SLACK_INTAKE_SPECS: CommandSpec[] = [
  {
    path: ['slack-intake', 'status'],
    summary: 'Show Slack intake settings, poller state and what was done with recent mentions',
    usage: 'orca slack-intake status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [HOST_NOTE]
  },
  {
    path: ['slack-intake', 'enable'],
    summary: 'Start turning Slack threads that mention you into Orca workspaces',
    usage: 'orca slack-intake enable [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      HOST_NOTE,
      'Needs a Slack user token first: orca slack-intake token set.',
      'The first poll starts from now; older mentions are not replayed.'
    ]
  },
  {
    path: ['slack-intake', 'disable'],
    summary: 'Stop polling Slack for mentions',
    usage: 'orca slack-intake disable [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['slack-intake', 'set'],
    summary: 'Change Slack intake options',
    usage:
      'orca slack-intake set [--interval <seconds>] [--max-age <hours>] [--exclude <U…,U…>] [--default-project <project> | --clear-default-project] [--agent <agent>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'interval',
      'max-age',
      'exclude',
      'default-project',
      'clear-default-project',
      'agent'
    ],
    booleanFlags: ['clear-default-project'],
    notes: [
      '--exclude replaces the list of Slack user ids whose mentions are ignored (default U01U66ZPHFG, GitHub notifications); pass "" to clear it.',
      'Projects are named by id, name or path, as in `orca repo list`.'
    ],
    examples: [
      'orca slack-intake set --interval 60 --max-age 24 --default-project api',
      'orca slack-intake set --agent claude'
    ]
  },
  {
    path: ['slack-intake', 'map'],
    summary: 'Create question workspaces from a Slack channel in this project',
    usage: 'orca slack-intake map <channel> <project> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'channel', 'project'],
    positionalArgs: ['channel', 'project'],
    notes: [
      'A channel is its id (C…) or name (#eng). PR reviews always use the project whose git remote is the PR repository.'
    ],
    examples: ["orca slack-intake map '#eng-api' api"]
  },
  {
    path: ['slack-intake', 'unmap'],
    summary: 'Remove a Slack channel’s project mapping',
    usage: 'orca slack-intake unmap <channel> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'channel'],
    positionalArgs: ['channel']
  },
  {
    path: ['slack-intake', 'token', 'set'],
    summary: 'Save the Slack user token (xoxp-…) Slack intake reads mentions with, read from stdin',
    usage: 'orca slack-intake token set [--json] < token-file',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Reads the token from stdin so it never lands in shell history or a process list.',
      'Verified with Slack auth.test, which also fills in your Slack user id; sealed with the host’s secret store and never written in plain text.',
      'Needs the search:read and channels:history/groups:history/im:history/mpim:history scopes. Orca never posts or reacts in Slack.'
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
  interval: '--interval <seconds>   Seconds between polls (30-3600, default 60)',
  'max-age': '--max-age <hours>      Never handle mentions older than this (default 24)',
  exclude: '--exclude <U…,U…>      Slack user ids whose mentions are ignored',
  'default-project': '--default-project <p>  Project for questions in unmapped channels',
  'clear-default-project': '--clear-default-project  Skip questions in unmapped channels',
  agent: '--agent <agent>        Agent started in new workspaces (default claude)',
  channel: '--channel <channel>    Slack channel id (C…) or name',
  project: '--project <project>    Project id, name or path'
}

export function forkSlackIntakeFlagHelp(command: string, flag: string): string | undefined {
  return command.startsWith('slack-intake ') ? FLAG_HELP[flag] : undefined
}
