import { jsonRecord } from './coder-tunnel-settings'

/** What `coder list -o json` says about one workspace, reduced to what the tunnel acts on. */
export type CoderWorkspaceState =
  | 'running'
  | 'starting'
  | 'stopped'
  | 'missing'
  | 'not-logged-in'
  | 'unknown'

const NOT_LOGGED_IN =
  /not logged in|coder login|session (?:token )?(?:has )?expired|status code 401|unauthorized/i
const AGENT_WAIT = /waiting for (?:the )?(?:workspace )?agent|workspace is (?:starting|building)/i

export function isCoderNotLoggedInOutput(text: string): boolean {
  return NOT_LOGGED_IN.test(text)
}

export function isCoderAgentWaitOutput(text: string): boolean {
  return AGENT_WAIT.test(text)
}

/** Drop ANSI colour and cursor codes; coder prints them even when piped. */
export function stripCoderOutput(text: string): string {
  // oxlint-disable-next-line no-control-regex -- matching the escape byte is the point
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim()
}

/** The most useful line of a failed run: the last one that reads like an error. */
export function coderFailureLine(lines: readonly string[]): string | null {
  const meaningful = lines.map(stripCoderOutput).filter(Boolean)
  for (let index = meaningful.length - 1; index >= 0; index -= 1) {
    if (/error|fail|unable|cannot|must|not /i.test(meaningful[index])) {
      return meaningful[index]
    }
  }
  return meaningful.at(-1) ?? null
}

/**
 * `latest_build.status` of the named workspace. `owner/name` matches the owner too; a bare name
 * matches the caller's own workspace first, as coder resolves it.
 */
export function coderWorkspaceStateFromList(json: string, workspace: string): CoderWorkspaceState {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return 'unknown'
  }
  if (!Array.isArray(parsed)) {
    return 'unknown'
  }
  const [owner, name] = workspace.includes('/') ? workspace.split('/', 2) : [null, workspace]
  const match = parsed
    .map(jsonRecord)
    .find((entry) => entry.name === name && (owner === null || entry.owner_name === owner))
  if (!match) {
    return 'missing'
  }
  const build = jsonRecord(match.latest_build)
  switch (build.status) {
    case 'running':
      return build.transition === 'start' ? 'running' : 'stopped'
    case 'pending':
    case 'starting':
      return build.transition === 'start' ? 'starting' : 'stopped'
    case 'stopping':
    case 'stopped':
    case 'failed':
    case 'canceling':
    case 'canceled':
      return 'stopped'
    case 'deleting':
    case 'deleted':
      return 'missing'
    default:
      return 'unknown'
  }
}
