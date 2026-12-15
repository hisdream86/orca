import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coderWorkspaceStateFromList, type CoderWorkspaceState } from './coder-tunnel-output'
import { normalizeCoderTunnelSettings, validateCoderTunnelConfig } from './coder-tunnel-settings'
import {
  CODER_TUNNEL_TIMING,
  type CoderChildExit,
  type CoderTunnelDeps
} from './coder-tunnel-policy'
import { CoderTunnelSupervisor } from './coder-tunnel-supervisor'

const CONFIG = { workspace: 'kevin-orca', remotePort: 6768, localPort: 16768 }

type FakeChild = {
  args: string[]
  killed: boolean
  line: (text: string) => void
  exit: (exit: CoderChildExit) => void
}

/** A mocked `coder`: each spawn is recorded; the test decides when it listens, prints and exits. */
function harness() {
  const children: FakeChild[] = []
  const listening = new Set<number>()
  let workspace: CoderWorkspaceState = 'running'
  const workspaceQueries: string[] = []
  const deps: CoderTunnelDeps = {
    spawn: (args, events) => {
      const child: FakeChild = {
        args,
        killed: false,
        line: events.onLine,
        exit: (exit) => {
          listening.delete(CONFIG.localPort)
          events.onExit(exit)
        }
      }
      children.push(child)
      return {
        pid: 1000 + children.length,
        kill: () => {
          child.killed = true
          // A real child exits a moment after the signal.
          void Promise.resolve().then(() => child.exit({ code: null, signal: 'SIGTERM' }))
        }
      }
    },
    isListening: async (port) => listening.has(port),
    workspaceState: async (name) => {
      workspaceQueries.push(name)
      return workspace
    },
    onChange: () => undefined
  }
  const supervisor = new CoderTunnelSupervisor('env-1', CONFIG, deps)
  return {
    supervisor,
    children,
    workspaceQueries,
    listen: () => listening.add(CONFIG.localPort),
    unlisten: () => listening.delete(CONFIG.localPort),
    setWorkspace: (next: CoderWorkspaceState) => {
      workspace = next
    },
    phase: () => supervisor.snapshot().phase
  }
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

describe('CoderTunnelSupervisor', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs coder port-forward without autostart and is connected once the port listens', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    expect(h.children).toHaveLength(1)
    expect(h.children[0].args).toEqual([
      'port-forward',
      'kevin-orca',
      '--tcp',
      '16768:6768',
      '--disable-autostart'
    ])
    expect(h.phase()).toBe('starting')
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    expect(h.phase()).toBe('connected')
  })

  it('restarts an exited coder with growing backoff, and resets it after a stable run', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.children[0].exit({ code: 1, signal: null })
    await tick()
    expect(h.phase()).toBe('reconnecting')
    expect(h.supervisor.snapshot().lastError).toContain('code 1')

    await tick(999)
    expect(h.children).toHaveLength(1)
    await tick(1)
    expect(h.children).toHaveLength(2)

    h.children[1].exit({ code: 1, signal: null })
    await tick(1_999)
    expect(h.children).toHaveLength(2)
    await tick(1)
    expect(h.children).toHaveLength(3)

    // Up long enough: the next exit starts again from the shortest delay.
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    expect(h.phase()).toBe('connected')
    await tick(CODER_TUNNEL_TIMING.stableMs)
    h.children[2].exit({ code: 1, signal: null })
    await tick(CODER_TUNNEL_TIMING.backoffBaseMs)
    expect(h.children).toHaveLength(4)
  })

  it('reuses an existing listener instead of starting a second coder, and takes over when it goes', async () => {
    const h = harness()
    h.listen()
    h.supervisor.start()
    await tick()
    expect(h.phase()).toBe('reusing')
    expect(h.children).toHaveLength(0)

    await tick(CODER_TUNNEL_TIMING.reuseRecheckMs)
    expect(h.children).toHaveLength(0)

    h.unlisten()
    await tick(CODER_TUNNEL_TIMING.reuseRecheckMs)
    expect(h.children).toHaveLength(1)
    expect(h.phase()).toBe('starting')
  })

  it('stops its coder on quit and never starts another', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    h.supervisor.stop()
    expect(h.children[0].killed).toBe(true)
    expect(h.phase()).toBe('stopped')
    await tick(10 * CODER_TUNNEL_TIMING.backoffMaxMs)
    expect(h.children).toHaveLength(1)
  })

  it('reports a coder that is not logged in and retries slowly without asking for the workspace', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.children[0].line(
      'Encountered an error running "coder port-forward": You are not logged in. Try logging in using \'coder login <url>\'.'
    )
    h.children[0].exit({ code: 1, signal: null })
    await tick()
    expect(h.phase()).toBe('not-logged-in')
    expect(h.supervisor.snapshot().lastError).toContain('not logged in')
    expect(h.workspaceQueries).toEqual([])

    await tick(CODER_TUNNEL_TIMING.blockedRetryMs - 1)
    expect(h.children).toHaveLength(1)
    await tick(1)
    expect(h.children).toHaveLength(2)
  })

  it('reports a stopped workspace instead of starting it, and connects once it runs', async () => {
    const h = harness()
    h.setWorkspace('stopped')
    h.supervisor.start()
    await tick()
    h.children[0].line('workspace must be started')
    h.children[0].exit({ code: 1, signal: null })
    await tick()
    expect(h.phase()).toBe('workspace-stopped')
    expect(h.workspaceQueries).toEqual(['kevin-orca'])

    h.setWorkspace('running')
    await tick(CODER_TUNNEL_TIMING.blockedRetryMs)
    expect(h.children).toHaveLength(2)
    expect(h.children[1].args).toContain('--disable-autostart')
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    expect(h.phase()).toBe('connected')
  })

  it('reports a starting workspace while coder waits for its agent', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.children[0].line('==> Waiting for the workspace agent to connect')
    expect(h.phase()).toBe('workspace-starting')
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    expect(h.phase()).toBe('connected')
  })

  it('reports a missing coder CLI', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.children[0].exit({ code: null, signal: null, spawnError: 'ENOENT' })
    await tick()
    expect(h.phase()).toBe('coder-missing')
  })

  it('restarts a coder that still listens after the server stopped answering through it', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    h.supervisor.noteServerUnreachable()
    await tick(CODER_TUNNEL_TIMING.staleMs - 1)
    expect(h.children[0].killed).toBe(false)
    await tick(1)
    expect(h.children[0].killed).toBe(true)
    await tick(CODER_TUNNEL_TIMING.backoffBaseMs)
    expect(h.children).toHaveLength(2)
  })

  it('keeps a tunnel whose server answered again', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.listen()
    await tick(CODER_TUNNEL_TIMING.readyPollMs)
    h.supervisor.noteServerUnreachable()
    await tick(1_000)
    h.supervisor.noteServerReachable()
    await tick(CODER_TUNNEL_TIMING.staleMs)
    expect(h.children[0].killed).toBe(false)
    expect(h.phase()).toBe('connected')
  })

  it('settles a waiting probe as soon as the tunnel is blocked', async () => {
    const h = harness()
    h.setWorkspace('stopped')
    h.supervisor.start()
    await tick()
    const settled = h.supervisor.settle(20_000)
    h.children[0].exit({ code: 1, signal: null })
    await tick()
    expect((await settled).phase).toBe('workspace-stopped')
  })

  it('restarts coder with new arguments when the setting changes', async () => {
    const h = harness()
    h.supervisor.start()
    await tick()
    h.supervisor.reconfigure({ ...CONFIG, remotePort: 7000 })
    expect(h.children[0].killed).toBe(true)
    await tick()
    expect(h.children).toHaveLength(2)
    expect(h.children[1].args).toContain('16768:7000')
  })
})

describe('coder tunnel settings and coder output', () => {
  it('drops invalid entries and defaults the remote port', () => {
    expect(
      normalizeCoderTunnelSettings({
        environments: {
          good: { workspace: 'kevin-orca', localPort: 16768 },
          badPort: { workspace: 'x', localPort: 70000 },
          badName: { workspace: 'has space', localPort: 1 }
        }
      })
    ).toEqual({
      environments: { good: { workspace: 'kevin-orca', remotePort: 6768, localPort: 16768 } }
    })
    expect(() => validateCoderTunnelConfig({ workspace: '-x', localPort: 1 })).toThrow()
  })

  it('reads the workspace state from `coder list -o json`', () => {
    const list = (status: string, transition: string, name = 'kevin-orca', owner = 'kevin') =>
      JSON.stringify([{ name, owner_name: owner, latest_build: { status, transition } }])
    expect(coderWorkspaceStateFromList(list('running', 'start'), 'kevin-orca')).toBe('running')
    expect(coderWorkspaceStateFromList(list('stopped', 'stop'), 'kevin-orca')).toBe('stopped')
    expect(coderWorkspaceStateFromList(list('starting', 'start'), 'kevin-orca')).toBe('starting')
    expect(coderWorkspaceStateFromList(list('failed', 'start'), 'kevin-orca')).toBe('stopped')
    expect(coderWorkspaceStateFromList(list('running', 'start'), 'other')).toBe('missing')
    expect(coderWorkspaceStateFromList(list('running', 'start'), 'kevin/kevin-orca')).toBe(
      'running'
    )
    expect(coderWorkspaceStateFromList(list('running', 'start'), 'someone/kevin-orca')).toBe(
      'missing'
    )
    expect(coderWorkspaceStateFromList('not json', 'kevin-orca')).toBe('unknown')
  })
})
