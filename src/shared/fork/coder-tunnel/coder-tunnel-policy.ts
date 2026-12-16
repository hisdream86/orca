import {
  coderFailureLine,
  isCoderNotLoggedInOutput,
  stripCoderOutput,
  type CoderWorkspaceState
} from './coder-tunnel-output'
import type { CoderTunnelConfig } from './coder-tunnel-settings'
import {
  isCoderTunnelBlocked,
  isCoderTunnelUp,
  type CoderTunnelPhase,
  type CoderTunnelState
} from './coder-tunnel-status'

export type CoderChildExit = {
  code: number | null
  signal: string | null
  /** Set when the process never started, e.g. ENOENT when there is no coder on PATH. */
  spawnError?: string
}

export type CoderChild = {
  pid: number | null
  kill(): void
}

export type CoderTunnelDeps = {
  /**
   * Runs `coder <args>`; reports each output line, then the exit exactly once. `holdStdin` keeps
   * coder's stdin open; `kill()` then closes it first, so a remote command reading it sees EOF.
   */
  spawn(
    args: string[],
    events: { onLine(line: string): void; onExit(exit: CoderChildExit): void },
    options?: { holdStdin?: boolean }
  ): CoderChild
  /** Whether something accepts TCP connections on 127.0.0.1:<port>. */
  isListening(port: number): Promise<boolean>
  workspaceState(workspace: string): Promise<CoderWorkspaceState>
  onChange(state: CoderTunnelState): void
}

export const CODER_TUNNEL_TIMING = {
  backoffBaseMs: 1_000,
  backoffMaxMs: 60_000,
  /** Logged out, stopped workspace or no CLI: check again slowly so fixing it outside Orca is enough. */
  blockedRetryMs: 30_000,
  workspaceStartingRetryMs: 5_000,
  readyPollMs: 1_000,
  reuseRecheckMs: 15_000,
  /** Up this long before an exit counts as a fresh failure rather than a flap. */
  stableMs: 30_000,
  /** The server unreachable this long through a listening tunnel: restart coder. */
  staleMs: 20_000
} as const

export function coderPortForwardArgs(config: CoderTunnelConfig): string[] {
  // --disable-autostart: a stopped workspace is reported, never started behind the owner's back.
  return [
    'port-forward',
    config.workspace,
    '--tcp',
    `${config.localPort}:${config.remotePort}`,
    '--disable-autostart'
  ]
}

export function coderTunnelRetryDelayMs(phase: CoderTunnelPhase, attempt: number): number {
  if (isCoderTunnelBlocked(phase)) {
    return CODER_TUNNEL_TIMING.blockedRetryMs
  }
  if (phase === 'workspace-starting') {
    return CODER_TUNNEL_TIMING.workspaceStartingRetryMs
  }
  const { backoffBaseMs, backoffMaxMs } = CODER_TUNNEL_TIMING
  return Math.min(backoffMaxMs, backoffBaseMs * 2 ** Math.max(0, attempt))
}

/**
 * Why coder exited, from its own output. A null phase means the output does not say: ask Coder for
 * the workspace's state before choosing one.
 */
export function classifyCoderExit(
  exit: CoderChildExit,
  output: readonly string[]
): { error: string; phase: CoderTunnelPhase | null } {
  if (exit.spawnError === 'ENOENT') {
    return {
      error: 'The coder CLI was not found on PATH. Install it, then run `coder login`.',
      phase: 'coder-missing'
    }
  }
  if (exit.spawnError) {
    return { error: `Could not start coder: ${exit.spawnError}`, phase: 'reconnecting' }
  }
  const error =
    coderFailureLine(output) ??
    `coder port-forward exited (${exit.signal ?? `code ${exit.code ?? 'unknown'}`})`
  const text = output.join('\n')
  if (isCoderNotLoggedInOutput(text)) {
    return { error, phase: 'not-logged-in' }
  }
  // Another process took the port between the check and the bind; the next check reuses it.
  if (/address already in use|bind: /i.test(text)) {
    return { error, phase: 'reconnecting' }
  }
  return { error, phase: null }
}

export function phaseForWorkspace(workspace: CoderWorkspaceState): CoderTunnelPhase {
  switch (workspace) {
    case 'not-logged-in':
      return 'not-logged-in'
    case 'stopped':
    case 'missing':
      return 'workspace-stopped'
    case 'starting':
      return 'workspace-starting'
    case 'running':
    case 'unknown':
      return 'reconnecting'
  }
}

export function initialCoderTunnelState(
  environmentId: string,
  config: CoderTunnelConfig
): CoderTunnelState {
  return {
    environmentId,
    ...config,
    phase: 'stopped',
    lastError: null,
    lastErrorAt: null,
    since: Date.now(),
    attempt: 0,
    retryAt: null,
    pid: null
  }
}

/** Up, blocked on the person, or failed with a restart waiting: a probe reports it rather than wait. */
export function isCoderTunnelSettled(state: CoderTunnelState): boolean {
  return (
    isCoderTunnelUp(state.phase) ||
    isCoderTunnelBlocked(state.phase) ||
    (state.retryAt !== null && state.lastError !== null)
  )
}

const OUTPUT_LINES = 40

/** Keeps the last lines of coder's output for the error report; returns the cleaned line, if any. */
export function appendCoderOutput(output: string[], line: string): string | null {
  const clean = stripCoderOutput(line)
  if (!clean) {
    return null
  }
  output.push(clean)
  if (output.length > OUTPUT_LINES) {
    output.shift()
  }
  return clean
}

/** Resolves when `ready()` holds (re-checked by each waiter call), on timeout, or on abort. */
export async function waitUntil(
  ready: () => boolean,
  waiters: Set<() => void>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<void> {
  if (ready() || signal?.aborted) {
    return
  }
  await new Promise<void>((resolve) => {
    const done = (): void => {
      waiters.delete(check)
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const check = (): void => {
      if (ready()) {
        done()
      }
    }
    const timer = setTimeout(done, timeoutMs)
    waiters.add(check)
    signal?.addEventListener('abort', done, { once: true })
  })
}
