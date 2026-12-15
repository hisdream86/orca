import { isCoderAgentWaitOutput } from './coder-tunnel-output'
import {
  classifyCoderExit,
  CODER_TUNNEL_TIMING,
  coderPortForwardArgs,
  coderTunnelRetryDelayMs,
  appendCoderOutput,
  initialCoderTunnelState,
  isCoderTunnelSettled,
  phaseForWorkspace,
  waitUntil,
  type CoderChild,
  type CoderChildExit,
  type CoderTunnelDeps
} from './coder-tunnel-policy'
import { sameCoderTunnelConfig, type CoderTunnelConfig } from './coder-tunnel-settings'
import {
  isCoderTunnelUp,
  type CoderTunnelPhase,
  type CoderTunnelState
} from './coder-tunnel-status'

type TimerName = 'retryTimer' | 'pollTimer' | 'staleTimer'

/** Keeps one environment's `coder port-forward` running; every side effect goes through deps. */
export class CoderTunnelSupervisor {
  private config: CoderTunnelConfig
  private readonly deps: CoderTunnelDeps
  private state: CoderTunnelState
  private child: CoderChild | null = null
  private restarting: CoderChild | null = null
  private output: string[] = []
  private generation = 0
  private stopped = true
  private checking = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private staleTimer: ReturnType<typeof setTimeout> | null = null
  private upSince: number | null = null
  private readonly waiters = new Set<() => void>()

  constructor(environmentId: string, config: CoderTunnelConfig, deps: CoderTunnelDeps) {
    this.config = config
    this.deps = deps
    this.state = initialCoderTunnelState(environmentId, config)
  }

  snapshot(): CoderTunnelState {
    return { ...this.state }
  }

  start(): void {
    if (!this.stopped) {
      return
    }
    this.stopped = false
    void this.ensure()
  }

  stop(): void {
    this.stopped = true
    this.generation += 1
    this.clearTimers()
    this.killChild()
    this.update({ phase: 'stopped', retryAt: null })
  }

  /** A changed setting restarts coder with the new arguments; an unchanged one is a no-op. */
  reconfigure(config: CoderTunnelConfig): void {
    if (sameCoderTunnelConfig(config, this.config)) {
      return
    }
    this.config = config
    this.generation += 1
    this.clearTimers()
    this.killChild()
    this.update({ ...config, attempt: 0, retryAt: null, lastError: null, lastErrorAt: null })
    if (!this.stopped) {
      void this.ensure()
    }
  }

  /**
   * Before connecting, or when the connection dropped: re-check a reused listener now. A scheduled
   * restart keeps its backoff, so frequent probes cannot turn it into a spawn loop.
   */
  noteConnecting(): void {
    if (!this.stopped && !this.child && !this.checking && this.state.phase === 'reusing') {
      void this.ensure()
    }
  }

  /** The person asked to retry: run a scheduled restart now. */
  retryNow(): void {
    if (!this.stopped && !this.child && !this.checking) {
      void this.ensure()
    }
  }

  /** The Orca server stopped answering: a tunnel whose coder still listens may be stale. */
  noteServerUnreachable(): void {
    if (this.stopped) {
      return
    }
    if (this.state.phase !== 'connected' || !this.child) {
      this.noteConnecting()
      return
    }
    if (this.staleTimer !== null) {
      return
    }
    const child = this.child
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null
      if (this.child === child && this.state.phase === 'connected') {
        // Keep it as ours until it exits, so the restart never mistakes it for someone else's.
        this.restarting = child
        this.recordError('The Orca server stopped answering through the tunnel; restarting coder.')
        this.update({ phase: 'reconnecting' })
        try {
          child.kill()
        } catch {
          // Already gone; its exit is on the way.
        }
      }
    }, CODER_TUNNEL_TIMING.staleMs)
  }

  noteServerReachable(): void {
    this.clear('staleTimer')
  }

  /** Resolves once the tunnel is up or blocked on the person, or after `timeoutMs`. */
  async settle(timeoutMs: number, signal?: AbortSignal): Promise<CoderTunnelState> {
    const settled = (): boolean => this.stopped || isCoderTunnelSettled(this.state)
    await waitUntil(settled, this.waiters, timeoutMs, signal)
    return this.snapshot()
  }

  private async ensure(): Promise<void> {
    if (this.stopped || this.child || this.checking) {
      return
    }
    this.clear('retryTimer')
    const generation = this.generation
    this.checking = true
    let listening = false
    try {
      listening = await this.deps.isListening(this.config.localPort)
    } finally {
      this.checking = false
    }
    if (generation !== this.generation || this.stopped || this.child) {
      return
    }
    if (listening) {
      // Someone else (a manual `coder port-forward`, another app) already serves the port: use it.
      this.upSince ??= Date.now()
      this.update({ phase: 'reusing', retryAt: null, pid: null })
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null
        void this.ensure()
      }, CODER_TUNNEL_TIMING.reuseRecheckMs)
      return
    }
    this.spawnChild()
  }

  private spawnChild(): void {
    const generation = this.generation
    this.output = []
    this.upSince = null
    let child: CoderChild | null = null
    let earlyExit: CoderChildExit | null = null
    // Until spawn returns, `child` is null; output and an exit that early still belong to this run.
    const owns = (): boolean =>
      generation === this.generation && (child === null || this.child === child)
    const spawned = this.deps.spawn(coderPortForwardArgs(this.config), {
      onLine: (line) => {
        if (!owns()) {
          return
        }
        const clean = appendCoderOutput(this.output, line)
        if (clean && this.state.phase === 'starting' && isCoderAgentWaitOutput(clean)) {
          this.update({ phase: 'workspace-starting' })
        }
      },
      onExit: (exit) => {
        if (child === null) {
          earlyExit = exit
        } else if (owns()) {
          this.afterExit(child, exit)
        }
      }
    })
    child = spawned
    if (generation !== this.generation || this.stopped) {
      spawned.kill()
      return
    }
    this.child = spawned
    this.update({ phase: 'starting', retryAt: null, pid: spawned.pid })
    if (earlyExit) {
      this.afterExit(spawned, earlyExit)
      return
    }
    this.pollReady(spawned)
  }

  private pollReady(child: CoderChild): void {
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      if (this.child !== child) {
        return
      }
      const generation = this.generation
      void this.deps.isListening(this.config.localPort).then((listening) => {
        if (generation !== this.generation || this.child !== child) {
          return
        }
        if (listening) {
          this.upSince = Date.now()
          this.update({ phase: 'connected' })
        } else {
          this.pollReady(child)
        }
      })
    }, CODER_TUNNEL_TIMING.readyPollMs)
  }

  private afterExit(child: CoderChild, exit: CoderChildExit): void {
    const restarting = this.restarting === child
    this.restarting = null
    if (this.child === child) {
      this.child = null
    }
    this.clear('pollTimer')
    this.clear('staleTimer')
    if (this.stopped) {
      return
    }
    const stable =
      this.upSince !== null && Date.now() - this.upSince >= CODER_TUNNEL_TIMING.stableMs
    const attempt = stable ? 0 : this.state.attempt
    this.upSince = null
    if (restarting) {
      this.scheduleRetry('reconnecting', attempt)
      return
    }
    const verdict = classifyCoderExit(exit, this.output)
    this.recordError(verdict.error)
    if (verdict.phase) {
      this.scheduleRetry(verdict.phase, attempt)
      return
    }
    const generation = this.generation
    const retry = (phase: CoderTunnelPhase): void => {
      if (generation === this.generation && !this.stopped && !this.child) {
        this.scheduleRetry(phase, attempt)
      }
    }
    void this.deps.workspaceState(this.config.workspace).then(
      (workspace) => {
        if (workspace === 'missing') {
          this.recordError(`Coder workspace ${this.config.workspace} was not found.`)
        }
        retry(phaseForWorkspace(workspace))
      },
      () => retry('reconnecting')
    )
  }

  private scheduleRetry(phase: CoderTunnelPhase, attempt: number): void {
    const delay = coderTunnelRetryDelayMs(phase, attempt)
    this.clear('retryTimer')
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.update({ retryAt: null })
      void this.ensure()
    }, delay)
    this.update({ phase, attempt: attempt + 1, retryAt: Date.now() + delay, pid: null })
  }

  private recordError(message: string): void {
    this.state = { ...this.state, lastError: message, lastErrorAt: Date.now() }
  }

  private killChild(): void {
    const child = this.child
    this.child = null
    this.restarting = null
    this.clear('pollTimer')
    try {
      child?.kill()
    } catch {
      // Already gone.
    }
  }

  private clear(name: TimerName): void {
    const timer = this[name]
    if (timer !== null) {
      clearTimeout(timer)
      this[name] = null
    }
  }

  private clearTimers(): void {
    this.clear('retryTimer')
    this.clear('pollTimer')
    this.clear('staleTimer')
  }

  private update(patch: Partial<CoderTunnelState>): void {
    const next = { ...this.state, ...patch }
    if (patch.phase !== undefined && patch.phase !== this.state.phase) {
      next.since = Date.now()
    }
    if (patch.phase !== undefined && isCoderTunnelUp(patch.phase)) {
      next.retryAt = null
    }
    this.state = next
    this.deps.onChange(this.snapshot())
    for (const waiter of this.waiters) {
      waiter()
    }
  }
}
