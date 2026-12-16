import type { CommandSpec } from '../../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../../shared/cli/cli-argument-boundary'

const SLACK_EXAMPLE_URL = 'https://acme.slack.com/archives/C0123ABCD/p1700000000123456'

const FORK_SLACK_SPECS: CommandSpec[] = [
  {
    path: ['reference', 'label'],
    summary: 'Set or clear the display label of a linked Slack thread',
    usage:
      'orca reference label <slack-url> (--label <text> | --clear) --worktree <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'url', 'key', 'label', 'clear'],
    booleanFlags: ['clear'],
    positionalArgs: ['url'],
    notes: ['Labels are stored in Orca only; Orca never reads names from Slack.'],
    examples: [
      `orca reference label ${SLACK_EXAMPLE_URL} --label '#api · deploy review' --worktree name:api`
    ]
  },
  {
    path: ['reference', 'slack-team', 'list'],
    summary: 'List the Slack team IDs used to open thread links in the Slack app',
    usage: 'orca reference slack-team list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['reference', 'slack-team', 'set'],
    summary: 'Open a Slack workspace host’s thread links in the Slack app with this team ID',
    usage: 'orca reference slack-team set <host> <team-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'host', 'team-id'],
    positionalArgs: ['host', 'team-id'],
    notes: [
      'Archive permalinks name the workspace by host only; the Slack app needs its team ID (T…, or the E… enterprise ID).',
      'Without one, thread links open in the browser, which hands off to the Slack app.',
      'Saved in this profile’s userData (fork-slack-team-ids.json); the app reads it on each open.'
    ],
    examples: ['orca reference slack-team set acme.slack.com T0123ABCD']
  },
  {
    path: ['reference', 'slack-team', 'remove'],
    summary: 'Forget the Slack team ID saved for a workspace host',
    usage: 'orca reference slack-team remove <host> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'host'],
    positionalArgs: ['host']
  },
  {
    path: ['reference', 'slack-rows', 'get'],
    summary: 'Show whether workspace cards show the latest linked Slack thread',
    usage: 'orca reference slack-rows get [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['reference', 'slack-rows', 'set'],
    summary: 'Show or hide the latest linked Slack thread beside the card badge',
    usage: 'orca reference slack-rows set <on|off> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'state'],
    positionalArgs: ['state'],
    notes: [
      "On by default. Off leaves only the card's Slack badge and its count; a click still lists every thread.",
      "Saved in this profile's userData (fork-slack-settings.json); open windows update at once."
    ],
    examples: ['orca reference slack-rows set off']
  }
]

/** Adds `--label` to `reference add` and appends the fork's commands after upstream's specs. */
export function withForkSlackReferenceSpecs(specs: readonly CommandSpec[]): CommandSpec[] {
  const patched = specs.map((spec) =>
    spec.path.join(' ') === 'reference add'
      ? {
          ...spec,
          usage: spec.usage.replace(' [--json]', ' [--label <text>] [--json]'),
          allowedFlags: [...spec.allowedFlags, 'label'],
          notes: [
            ...(spec.notes ?? []),
            'Slack message or thread permalinks link the thread. --label names one Slack thread; on an already linked thread it changes the label.'
          ],
          examples: [
            ...(spec.examples ?? []),
            `orca reference add ${SLACK_EXAMPLE_URL} --label '#api · deploy review' --worktree name:api`
          ]
        }
      : spec
  )
  return [...patched, ...FORK_SLACK_SPECS]
}

const FORK_SLACK_FLAG_HELP: Record<string, Record<string, string>> = {
  'reference add': {
    label: '--label <text>         Display label for one Slack thread link'
  },
  'reference label': {
    url: '--url <slack-url>      Linked Slack thread URL',
    key: '--key <key>            Opaque key from reference list',
    label: '--label <text>         New display label',
    clear: '--clear                Remove the label and show channel · date again'
  },
  'reference slack-rows set': {
    state: '--state <on|off>       Show the latest Slack thread beside the card badge'
  }
}

export function forkSlackFlagHelp(command: string, flag: string): string | undefined {
  return FORK_SLACK_FLAG_HELP[command]?.[flag]
}
