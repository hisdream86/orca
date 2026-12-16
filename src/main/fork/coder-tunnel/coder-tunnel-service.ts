import { watch, type FSWatcher } from 'node:fs'
import {
  CODER_TUNNEL_SETTINGS_FILE,
  readCoderTunnelSettings,
  writeCoderTunnelSettings,
  writeCoderTunnelStatusFile
} from '../../../shared/fork/coder-tunnel/coder-tunnel-files'
import {
  coderTunnelPortOwner,
  validateCoderTunnelConfig,
  type CoderTunnelSettings
} from '../../../shared/fork/coder-tunnel/coder-tunnel-settings'
import {
  describeCoderTunnelPhase,
  isCoderTunnelUp,
  wantsSignInForward,
  type CoderTunnelPhase,
  type CoderTunnelState,
  type CoderTunnelStatus
} from '../../../shared/fork/coder-tunnel/coder-tunnel-status'
import type { CoderTunnelDeps } from '../../../shared/fork/coder-tunnel/coder-tunnel-policy'
import { CoderTunnelSupervisor } from '../../../shared/fork/coder-tunnel/coder-tunnel-supervisor'
import { SignInForwarder } from '../../../shared/fork/coder-tunnel/sign-in-forwarder'
import type { CoderTunnelProbeGate } from './coder-tunnel-gate'

/** How long a status probe waits for the tunnel before reporting its state instead. */
const PROBE_WAIT_MS = 20_000
const STATUS_WRITE_DEBOUNCE_MS = 250

export type CoderTunnelServiceDeps = {
  userDataPath: string
  /** Supervisor side effects; `onChange` is filled in by the service. */
  supervisorDeps: Omit<CoderTunnelDeps, 'onChange'>
  broadcast: (status: CoderTunnelStatus) => void
  /** Sign-in forward events: port numbers and states only. */
  log?: (message: string) => void
}

/** Owns one supervisor per environment with "Open through Coder" set; desktop app only. */
export class CoderTunnelService implements CoderTunnelProbeGate {
  private readonly deps: CoderTunnelServiceDeps
  private readonly supervisors = new Map<string, CoderTunnelSupervisor>()
  /** One pod sign-in callback forward (claude, tsh) per Coder workspace. */
  private readonly signInForwards = new Map<string, SignInForwarder>()
  private settings: CoderTunnelSettings = { environments: {} }
  private ready: Promise<void> = Promise.resolve()
  private stopped = false
  private watcher: FSWatcher | null = null
  private writeTimer: ReturnType<typeof setTimeout> | null = null
  private reloading: Promise<void> | null = null

  constructor(deps: CoderTunnelServiceDeps) {
    this.deps = deps
  }

  start(): void {
    this.ready = this.reload()
    try {
      this.watcher = watch(this.deps.userDataPath, (_event, file) => {
        if (file === CODER_TUNNEL_SETTINGS_FILE) {
          void this.reload()
        }
      })
      this.watcher.on('error', () => {
        this.watcher?.close()
        this.watcher = null
      })
    } catch (error) {
      // CLI edits then apply on the next app start; Settings changes reload directly.
      console.warn(
        '[coder-tunnel] cannot watch settings:',
        error instanceof Error ? error.message : error
      )
    }
  }

  /** Resolves once the final (empty) status is written. */
  stop(): Promise<void> {
    this.stopped = true
    this.watcher?.close()
    this.watcher = null
    for (const supervisor of this.supervisors.values()) {
      supervisor.stop()
    }
    this.supervisors.clear()
    for (const forwarder of this.signInForwards.values()) {
      forwarder.stop()
    }
    this.signInForwards.clear()
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    return this.writeStatus()
  }

  status(): CoderTunnelStatus {
    const tunnels: Record<string, CoderTunnelState> = {}
    for (const [id, supervisor] of this.supervisors) {
      const snapshot = supervisor.snapshot()
      tunnels[id] = {
        ...snapshot,
        signInForward: this.signInForwards.get(snapshot.workspace)?.snapshot() ?? null
      }
    }
    return { settings: this.settings, supervising: !this.stopped, tunnels }
  }

  async set(environmentId: string, input: Record<string, unknown>): Promise<CoderTunnelStatus> {
    const config = validateCoderTunnelConfig(input)
    const current = await readCoderTunnelSettings(this.deps.userDataPath)
    if (coderTunnelPortOwner(current, config.localPort, environmentId)) {
      throw new Error(`Local port ${config.localPort} is already used by another environment.`)
    }
    await writeCoderTunnelSettings(this.deps.userDataPath, {
      environments: { ...current.environments, [environmentId]: config }
    })
    await this.reload()
    return this.status()
  }

  async clear(environmentId: string): Promise<CoderTunnelStatus> {
    const current = await readCoderTunnelSettings(this.deps.userDataPath)
    if (environmentId in current.environments) {
      const { [environmentId]: _removed, ...rest } = current.environments
      await writeCoderTunnelSettings(this.deps.userDataPath, { environments: rest })
    }
    await this.reload()
    return this.status()
  }

  retry(environmentId: string): CoderTunnelStatus {
    this.supervisors.get(environmentId)?.retryNow()
    return this.status()
  }

  async ensureForProbe(
    environmentId: string,
    signal: AbortSignal
  ): Promise<{ code: string; message: string } | null> {
    await this.ready
    const supervisor = this.supervisors.get(environmentId)
    if (!supervisor || this.stopped) {
      return null
    }
    supervisor.noteConnecting()
    const state = await supervisor.settle(PROBE_WAIT_MS, signal)
    if (isCoderTunnelUp(state.phase)) {
      return null
    }
    const detail = state.lastError ? ` Last error: ${state.lastError}` : ''
    return {
      code: 'runtime_unavailable',
      message: `Coder tunnel: ${describeCoderTunnelPhase(state)}.${detail}`
    }
  }

  /** Fed from the environment's status snapshots: a drop retries or restarts the tunnel. */
  noteReachability(environmentId: string, reachable: boolean): void {
    const supervisor = this.supervisors.get(environmentId)
    if (reachable) {
      supervisor?.noteServerReachable()
    } else {
      supervisor?.noteServerUnreachable()
    }
  }

  /** A removed environment takes its setting with it. */
  async forgetEnvironment(environmentId: string): Promise<void> {
    if (this.supervisors.has(environmentId) || environmentId in this.settings.environments) {
      await this.clear(environmentId)
    }
  }

  private reload(): Promise<void> {
    // Serialize: a watch event during a reload queues one more pass instead of racing it.
    const run = async (): Promise<void> => {
      const settings = await readCoderTunnelSettings(this.deps.userDataPath)
      if (!this.stopped) {
        this.reconcile(settings)
      }
    }
    const next = (this.reloading ?? Promise.resolve()).then(run, run)
    this.reloading = next
    return next
  }

  private reconcile(settings: CoderTunnelSettings): void {
    this.settings = settings
    for (const [id, supervisor] of this.supervisors) {
      if (!(id in settings.environments)) {
        supervisor.stop()
        this.supervisors.delete(id)
      }
    }
    for (const [id, config] of Object.entries(settings.environments)) {
      const existing = this.supervisors.get(id)
      if (existing) {
        existing.reconfigure(config)
        continue
      }
      const supervisor = new CoderTunnelSupervisor(id, config, {
        ...this.deps.supervisorDeps,
        onChange: () => this.supervisorChanged()
      })
      this.supervisors.set(id, supervisor)
      supervisor.start()
    }
    this.supervisorChanged()
  }

  private supervisorChanged(): void {
    if (!this.stopped) {
      this.syncSignIn()
    }
    this.changed()
  }

  private syncSignIn(): void {
    const phases = new Map<string, CoderTunnelPhase[]>()
    for (const supervisor of this.supervisors.values()) {
      const { workspace, phase } = supervisor.snapshot()
      phases.set(workspace, [...(phases.get(workspace) ?? []), phase])
    }
    const excluded = new Set(
      Object.values(this.settings.environments).flatMap((config) => [
        config.localPort,
        config.remotePort
      ])
    )
    for (const [workspace, forwarder] of this.signInForwards) {
      if (wantsSignInForward(phases.get(workspace) ?? [], true)) {
        forwarder.setExcluded(excluded)
      } else {
        forwarder.stop()
        this.signInForwards.delete(workspace)
      }
    }
    for (const [workspace, workspacePhases] of phases) {
      if (this.signInForwards.has(workspace) || !wantsSignInForward(workspacePhases, false)) {
        continue
      }
      const log =
        this.deps.log ??
        ((message: string) => console.info(`[coder-tunnel] sign-in forward: ${message}`))
      const forwarder = new SignInForwarder(
        workspace,
        {
          spawn: this.deps.supervisorDeps.spawn,
          isListening: this.deps.supervisorDeps.isListening,
          onChange: () => this.changed(),
          log
        },
        excluded
      )
      this.signInForwards.set(workspace, forwarder)
      forwarder.start()
    }
  }

  private changed(): void {
    if (this.stopped) {
      return
    }
    this.deps.broadcast(this.status())
    if (!this.writeTimer) {
      this.writeTimer = setTimeout(() => {
        this.writeTimer = null
        void this.writeStatus()
      }, STATUS_WRITE_DEBOUNCE_MS)
    }
  }

  private async writeStatus(): Promise<void> {
    try {
      await writeCoderTunnelStatusFile(this.deps.userDataPath, {
        pid: process.pid,
        updatedAt: Date.now(),
        tunnels: this.stopped ? {} : this.status().tunnels
      })
    } catch (error) {
      console.warn(
        '[coder-tunnel] could not write status:',
        error instanceof Error ? error.message : error
      )
    }
  }
}
