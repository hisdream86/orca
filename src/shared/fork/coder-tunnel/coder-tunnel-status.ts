import type { CoderTunnelConfig, CoderTunnelSettings } from './coder-tunnel-settings'

/**
 * - `starting`: our `coder port-forward` runs but does not listen yet.
 * - `connected`: our `coder port-forward` listens on the local port.
 * - `reusing`: something else already listened on the local port, so none was started.
 * - `reconnecting`: coder exited or the server stopped answering; a restart is scheduled.
 * - `workspace-starting`: the workspace is building or its agent is not connected yet.
 * - `workspace-stopped`: the workspace is stopped (it is never started automatically).
 * - `not-logged-in`: coder has no valid session; `coder login` fixes it.
 * - `coder-missing`: no `coder` CLI on PATH.
 * - `stopped`: not supervised (app quitting, or the setting was removed).
 */
export type CoderTunnelPhase =
  | 'starting'
  | 'connected'
  | 'reusing'
  | 'reconnecting'
  | 'workspace-starting'
  | 'workspace-stopped'
  | 'not-logged-in'
  | 'coder-missing'
  | 'stopped'

export type CoderTunnelState = CoderTunnelConfig & {
  environmentId: string
  phase: CoderTunnelPhase
  lastError: string | null
  lastErrorAt: number | null
  /** When the phase last changed. */
  since: number
  /** Restarts since the tunnel was last up. */
  attempt: number
  /** When the next restart is due, while one is scheduled. */
  retryAt: number | null
  /** The coder child process, while ours runs. */
  pid: number | null
}

export type CoderTunnelStatus = {
  settings: CoderTunnelSettings
  /** False outside the desktop app (headless serve, or the app is not running for the CLI). */
  supervising: boolean
  tunnels: Record<string, CoderTunnelState>
}

/** Written by the desktop app on every change so `orca coder-tunnel status` can read it. */
export type CoderTunnelStatusFile = {
  pid: number
  updatedAt: number
  tunnels: Record<string, CoderTunnelState>
}

export function isCoderTunnelUp(phase: CoderTunnelPhase): boolean {
  return phase === 'connected' || phase === 'reusing'
}

/** Phases that need the person (or the workspace owner) to act, not just time. */
export function isCoderTunnelBlocked(phase: CoderTunnelPhase): boolean {
  return phase === 'workspace-stopped' || phase === 'not-logged-in' || phase === 'coder-missing'
}

export function describeCoderTunnelPhase(state: CoderTunnelState): string {
  switch (state.phase) {
    case 'connected':
      return `forwarding 127.0.0.1:${state.localPort} to ${state.workspace}:${state.remotePort}`
    case 'reusing':
      return `reusing the existing listener on 127.0.0.1:${state.localPort}`
    case 'starting':
      return `starting coder port-forward ${state.workspace}`
    case 'reconnecting':
      return 'reconnecting'
    case 'workspace-starting':
      return `workspace ${state.workspace} is starting`
    case 'workspace-stopped':
      return `workspace ${state.workspace} is stopped; start it with \`coder start ${state.workspace}\``
    case 'not-logged-in':
      return 'coder is not logged in; run `coder login <url>`'
    case 'coder-missing':
      return 'the coder CLI was not found on PATH'
    case 'stopped':
      return 'not running'
  }
}
