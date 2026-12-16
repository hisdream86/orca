import type { CoderChild } from './coder-tunnel-policy'

/**
 * Pod sign-in callback ports. `claude` signing in to an HTTP MCP server (`/mcp`) and `tsh login`
 * with SSO both listen on 127.0.0.1:<port> in the pod and send the browser on this computer to
 * http://127.0.0.1:<port>/callback (or localhost), so that port is forwarded to the same port here.
 */

export const SIGN_IN_PORTS_PREFIX = 'orcastra-signin-ports:'
export const SIGN_IN_ERROR_PREFIX = 'orcastra-signin-error:'

/** Pod polls every 2 s; prints when the set changes, and every ~30 s as a heartbeat. */
export const SIGN_IN_HEARTBEAT_MS = 30_000

// Runs on the pod under `sh -c '...'`, so it must not contain a single quote. Each snapshot is one
// line: the `ss` columns from the local address on, for listeners whose process line names an
// allowed process (a superset; the exact name is checked here).
// A background reader ends the loop when stdin closes (this computer stopped the watch).
const POD_WATCH_SCRIPT =
  `command -v ss >/dev/null 2>&1 || { echo "${SIGN_IN_ERROR_PREFIX} ss-missing"; exit 3; }; ` +
  'exec 3<&0; ( cat <&3 >/dev/null 2>&1; kill $$ 2>/dev/null ) >/dev/null 2>&1 & ' +
  'p=-; n=0; while :; do ' +
  'c=$(ss -ltnpH 2>/dev/null | grep -E "claude|tsh" | tr -s " " | cut -d" " -f4- | sort | tr "\\n" "|"); ' +
  'n=$((n+1)); ' +
  `if [ "$c" != "$p" ] || [ $n -ge 15 ]; then echo "${SIGN_IN_PORTS_PREFIX} $c" || exit 0; p=$c; n=0; fi; ` +
  'sleep 2; done'

/**
 * - `forwarding`: our `coder port-forward <ws> --tcp P:P` runs.
 * - `in-use`: something on this computer already listens on P; skipped, re-checked on each report.
 * - `failed`: our port-forward exited; retried shortly while the pod port stays open.
 */
export type SignInPortPhase = 'forwarding' | 'in-use' | 'failed'

export type SignInPortState = { port: number; phase: SignInPortPhase }

export type SignInForwardState = {
  workspace: string
  /** The pod watch is connected and reporting. */
  watching: boolean
  ports: SignInPortState[]
}

export const SIGN_IN_TIMING = {
  watchBackoffBaseMs: 2_000,
  watchBackoffMaxMs: 60_000,
  /** The watch stayed up this long: its next exit restarts from the base delay. */
  watchStableMs: 30_000,
  /** No line from the pod this long (heartbeat is 30 s): the watch is stale, restart it. */
  silenceMs: SIGN_IN_HEARTBEAT_MS * 2 + 15_000,
  forwardRetryMs: 5_000
} as const

export function killCoderChild(child: CoderChild | null): void {
  try {
    child?.kill()
  } catch {
    // Already gone.
  }
}

export function signInWatchArgs(workspace: string): string[] {
  // coder joins the command into one string for the pod's shell; sh keeps it POSIX.
  return ['ssh', workspace, '--disable-autostart', '--', `sh -c '${POD_WATCH_SCRIPT}'`]
}

export function signInPortForwardArgs(workspace: string, port: number): string[] {
  return ['port-forward', workspace, '--tcp', `${port}:${port}`, '--disable-autostart']
}

export type SignInWatchLine =
  | { kind: 'ports'; ports: number[] }
  | { kind: 'error'; error: string }
  | { kind: 'other' }

const LOOPBACK_HOST = /^(?:127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3}|localhost)$/i

/** `127.0.0.1:52125`, `[::1]:52125` or `127.0.0.1%lo:52125` -> 52125; null if not loopback. */
export function loopbackListenPort(address: string): number | null {
  const match = /^(.*):(\d{1,5})$/.exec(address.trim())
  if (!match) {
    return null
  }
  const host = match[1].replace(/^\[(.*)\]$/, '$1').replace(/%[^%]*$/, '')
  const port = Number(match[2])
  if (!LOOPBACK_HOST.test(host) || port < 1024 || port > 65535) {
    return null
  }
  return port
}

/** Processes whose loopback listeners are sign-in callbacks. Keep this list small and explicit. */
export const SIGN_IN_PROCESS_NAMES: ReadonlySet<string> = new Set(['claude', 'tsh'])

/** The process column names an allowed process exactly, e.g. `users:(("tsh",pid=1,fd=3))`. */
export function isSignInListener(processColumn: string): boolean {
  for (const match of processColumn.matchAll(/(?:^|[(,])\("([^"]*)",pid=\d+/g)) {
    if (SIGN_IN_PROCESS_NAMES.has(match[1])) {
      return true
    }
  }
  return false
}

/** One line from the pod watch: the sorted loopback ports allowed processes listen on, or an error. */
export function parseSignInWatchLine(line: string): SignInWatchLine {
  const text = line.trim()
  if (text.startsWith(SIGN_IN_ERROR_PREFIX)) {
    return { kind: 'error', error: text.slice(SIGN_IN_ERROR_PREFIX.length).trim() || 'unknown' }
  }
  if (!text.startsWith(SIGN_IN_PORTS_PREFIX)) {
    return { kind: 'other' }
  }
  const ports = new Set<number>()
  for (const entry of text.slice(SIGN_IN_PORTS_PREFIX.length).split('|')) {
    const [address = '', ...rest] = entry.trim().split(' ')
    const port = loopbackListenPort(address)
    if (port !== null && isSignInListener(rest.join(' '))) {
      ports.add(port)
    }
  }
  return { kind: 'ports', ports: [...ports].sort((a, b) => a - b) }
}

/** What to start and stop so the forwards match the pod's ports, minus excluded ones. */
export function diffSignInPorts(
  forwarded: Iterable<number>,
  podPorts: Iterable<number>,
  excluded: ReadonlySet<number>
): { open: number[]; close: number[]; wanted: Set<number> } {
  const wanted = new Set([...podPorts].filter((port) => !excluded.has(port)))
  const current = new Set(forwarded)
  return {
    open: [...wanted].filter((port) => !current.has(port)),
    close: [...current].filter((port) => !wanted.has(port)),
    wanted
  }
}

export function samePorts(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return a.size === b.size && [...a].every((port) => b.has(port))
}
