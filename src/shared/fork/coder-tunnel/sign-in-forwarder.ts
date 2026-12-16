import type { CoderChild, CoderTunnelDeps } from './coder-tunnel-policy'
import {
  diffSignInPorts,
  killCoderChild,
  SIGN_IN_TIMING,
  signInPortForwardArgs,
  signInWatchArgs,
  parseSignInWatchLine,
  samePorts,
  type SignInForwardState,
  type SignInPortPhase,
  type SignInPortState
} from './sign-in-forward-ports'

export type SignInForwardDeps = Pick<CoderTunnelDeps, 'spawn' | 'isListening'> & {
  onChange(): void
  /** Port numbers and states only: never coder's output, links or tokens. */
  log(message: string): void
}

type Forward = {
  /** Null until the first check settles; kept while a re-check runs so the status holds still. */
  phase: SignInPortPhase | null
  checking: boolean
  child: CoderChild | null
  /** coder said another process holds the port (bound between our check and its bind). */
  bindFailed: boolean
  failures: number
  retryTimer: ReturnType<typeof setTimeout> | null
}

/** Forwards one workspace's pod sign-in callback ports (claude, tsh) to the same ports here. */
export class SignInForwarder {
  readonly workspace: string
  private readonly deps: SignInForwardDeps
  private excluded: ReadonlySet<number>
  private stopped = true
  private watcher: CoderChild | null = null
  private watching = false
  private watchAttempt = 0
  private watchStartedAt = 0
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  private silenceTimer: ReturnType<typeof setTimeout> | null = null
  private podPorts: number[] = []
  private readonly forwards = new Map<number, Forward>()

  constructor(workspace: string, deps: SignInForwardDeps, excluded: ReadonlySet<number>) {
    this.workspace = workspace
    this.deps = deps
    this.excluded = excluded
  }

  snapshot(): SignInForwardState {
    const ports: SignInPortState[] = []
    for (const [port, forward] of this.forwards) {
      if (forward.phase) {
        ports.push({ port, phase: forward.phase })
      }
    }
    ports.sort((a, b) => a.port - b.port)
    return { workspace: this.workspace, watching: this.watching, ports }
  }

  start(): void {
    if (!this.stopped) {
      return
    }
    this.stopped = false
    this.watchAttempt = 0
    this.startWatch()
  }

  /** Kills the pod watch and every port-forward. */
  stop(): void {
    if (this.stopped) {
      return
    }
    this.stopped = true
    this.clearWatchTimers()
    killCoderChild(this.watcher)
    this.watcher = null
    this.watching = false
    for (const port of this.forwards.keys()) {
      this.drop(port)
    }
    this.podPorts = []
  }

  /** The tunnels' own ports are never forwarded. */
  setExcluded(excluded: ReadonlySet<number>): void {
    if (samePorts(excluded, this.excluded)) {
      return
    }
    this.excluded = excluded
    if (!this.stopped) {
      this.apply(this.podPorts)
    }
  }

  private startWatch(): void {
    this.watchStartedAt = Date.now()
    let child: CoderChild | null = null
    let exitedEarly = false
    const owns = (): boolean => !this.stopped && (child === null || this.watcher === child)
    const spawned = this.deps.spawn(
      signInWatchArgs(this.workspace),
      {
        onLine: (line) => {
          if (owns()) {
            this.onWatchLine(line)
          }
        },
        onExit: () => {
          if (child === null) {
            exitedEarly = true
          } else if (owns()) {
            this.onWatchExit()
          }
        }
      },
      // Closing stdin ends the pod loop at once; the agent alone notices a dropped client late.
      { holdStdin: true }
    )
    child = spawned
    this.watcher = spawned
    if (exitedEarly) {
      this.onWatchExit()
      return
    }
    this.armSilence()
  }

  private onWatchLine(line: string): void {
    const parsed = parseSignInWatchLine(line)
    if (parsed.kind === 'other') {
      return
    }
    this.armSilence()
    if (parsed.kind === 'error') {
      this.deps.log(`watch on ${this.workspace} failed: ${parsed.error}`)
      return
    }
    if (!this.watching) {
      this.watching = true
      this.deps.log(`watching ${this.workspace} for sign-in callback ports`)
    }
    this.apply(parsed.ports)
  }

  private onWatchExit(): void {
    this.watcher = null
    this.clearWatchTimers()
    if (this.watching) {
      this.watching = false
      this.deps.log(`watch on ${this.workspace} ended; reconnecting`)
      this.deps.onChange()
    }
    if (this.stopped) {
      return
    }
    // Forwards stay: a sign-in in progress survives a watch blip; the next report reconciles them.
    if (Date.now() - this.watchStartedAt >= SIGN_IN_TIMING.watchStableMs) {
      this.watchAttempt = 0
    }
    const { watchBackoffBaseMs, watchBackoffMaxMs } = SIGN_IN_TIMING
    const delay = Math.min(watchBackoffMaxMs, watchBackoffBaseMs * 2 ** this.watchAttempt)
    this.watchAttempt += 1
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      if (!this.stopped && !this.watcher) {
        this.startWatch()
      }
    }, delay)
  }

  private armSilence(): void {
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer)
    }
    const watcher = this.watcher
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null
      if (watcher && this.watcher === watcher) {
        this.deps.log(`watch on ${this.workspace} went quiet; restarting it`)
        killCoderChild(watcher)
      }
    }, SIGN_IN_TIMING.silenceMs)
  }

  private apply(podPorts: number[]): void {
    this.podPorts = podPorts
    const { open, close, wanted } = diffSignInPorts(this.forwards.keys(), podPorts, this.excluded)
    for (const port of close) {
      this.drop(port)
      this.deps.log(`${port}: closed on ${this.workspace}; stopped forwarding`)
    }
    for (const port of open) {
      this.open(port)
    }
    // Whoever held a skipped port may have let go of it.
    for (const port of wanted) {
      if (this.forwards.get(port)?.phase === 'in-use') {
        this.open(port)
      }
    }
    this.deps.onChange()
  }

  private open(port: number): void {
    const forward: Forward = this.forwards.get(port) ?? {
      phase: null,
      checking: false,
      child: null,
      bindFailed: false,
      failures: 0,
      retryTimer: null
    }
    if (forward.checking) {
      return
    }
    forward.checking = true
    this.forwards.set(port, forward)
    void this.deps
      .isListening(port)
      .catch(() => false)
      .then((busy) => this.afterCheck(port, forward, busy))
  }

  private afterCheck(port: number, forward: Forward, busy: boolean): void {
    if (this.stopped || this.forwards.get(port) !== forward || !forward.checking) {
      return
    }
    forward.checking = false
    if (busy) {
      if (forward.phase !== 'in-use') {
        this.deps.log(`${port}: already in use on this computer; not forwarding it`)
      }
      forward.phase = 'in-use'
      this.deps.onChange()
      return
    }
    this.spawnForward(port, forward)
  }

  private spawnForward(port: number, forward: Forward): void {
    forward.bindFailed = false
    let child: CoderChild | null = null
    let earlyExit = false
    const owns = (): boolean =>
      !this.stopped &&
      this.forwards.get(port) === forward &&
      (child === null || forward.child === child)
    const spawned = this.deps.spawn(signInPortForwardArgs(this.workspace, port), {
      onLine: (line) => {
        if (owns() && /address already in use|bind: /i.test(line)) {
          forward.bindFailed = true
        }
      },
      onExit: () => {
        if (child === null) {
          earlyExit = true
        } else if (owns()) {
          this.afterForwardExit(port, forward)
        }
      }
    })
    child = spawned
    if (this.stopped || this.forwards.get(port) !== forward) {
      killCoderChild(spawned)
      return
    }
    forward.child = spawned
    forward.phase = 'forwarding'
    this.deps.log(`${port}: forwarding 127.0.0.1:${port} to ${this.workspace}:${port}`)
    if (earlyExit) {
      this.afterForwardExit(port, forward)
      return
    }
    this.deps.onChange()
  }

  private afterForwardExit(port: number, forward: Forward): void {
    forward.child = null
    if (forward.bindFailed) {
      forward.phase = 'in-use'
      this.deps.log(`${port}: already in use on this computer; not forwarding it`)
      this.deps.onChange()
      return
    }
    forward.phase = 'failed'
    forward.failures += 1
    if (forward.failures === 1) {
      this.deps.log(`${port}: port-forward exited; retrying every few seconds`)
    }
    forward.retryTimer = setTimeout(() => {
      forward.retryTimer = null
      if (!this.stopped && this.forwards.get(port) === forward && forward.phase === 'failed') {
        this.open(port)
      }
    }, SIGN_IN_TIMING.forwardRetryMs)
    this.deps.onChange()
  }

  private drop(port: number): void {
    const forward = this.forwards.get(port)
    if (!forward) {
      return
    }
    this.forwards.delete(port)
    if (forward.retryTimer !== null) {
      clearTimeout(forward.retryTimer)
    }
    const child = forward.child
    forward.child = null
    killCoderChild(child)
  }

  private clearWatchTimers(): void {
    clearTimeout(this.watchTimer ?? undefined)
    clearTimeout(this.silenceTimer ?? undefined)
    this.watchTimer = null
    this.silenceTimer = null
  }
}
