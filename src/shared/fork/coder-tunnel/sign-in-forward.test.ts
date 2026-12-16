import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoderChildExit, CoderTunnelDeps } from './coder-tunnel-policy'
import { wantsSignInForward } from './coder-tunnel-status'
import { SIGN_IN_TIMING, parseSignInWatchLine } from './sign-in-forward-ports'
import { SignInForwarder } from './sign-in-forwarder'

const ports = (...entries: string[]) => `orcastra-signin-ports: ${entries.join('|')}|`
const claudeAt = (address: string, pid = 83273) =>
  `${address} 0.0.0.0:* users:(("claude",pid=${pid},fd=21))`
const tshAt = (address: string) => `${address} 0.0.0.0:* users:(("tsh",pid=4242,fd=7))`

describe('parseSignInWatchLine', () => {
  it('keeps only loopback listeners owned by a process named exactly claude or tsh', () => {
    const line = ports(
      claudeAt('127.0.0.1:52125'),
      claudeAt('[::1]:52126'),
      tshAt('127.0.0.1:50088'),
      tshAt('0.0.0.0:50089'),
      '127.0.0.1:50090 0.0.0.0:* users:(("tshd",pid=9,fd=3))',
      '127.0.0.1:50091 0.0.0.0:* users:(("ssh",pid=9,fd=3))',
      '127.0.0.1:50092 0.0.0.0:* users:(("teleport",pid=9,fd=3))',
      '127.0.0.1:40789 0.0.0.0:* users:(("orca-agents",pid=1504,fd=3))',
      '127.0.0.1:40790 0.0.0.0:* users:(("claude-helper",pid=9,fd=3))',
      '127.0.0.1:40791 0.0.0.0:* users:(("node",pid=8,fd=3),("claude",pid=9,fd=4))',
      claudeAt('0.0.0.0:40792'),
      claudeAt('*:40793'),
      claudeAt('10.0.0.5:40794'),
      claudeAt('127.0.0.1:631')
    )
    expect(parseSignInWatchLine(line)).toEqual({
      kind: 'ports',
      ports: [40791, 50088, 52125, 52126]
    })
    expect(parseSignInWatchLine('orcastra-signin-ports: ')).toEqual({ kind: 'ports', ports: [] })
    expect(parseSignInWatchLine('orcastra-signin-error: ss-missing')).toEqual({
      kind: 'error',
      error: 'ss-missing'
    })
    expect(parseSignInWatchLine('Welcome to the workspace')).toEqual({ kind: 'other' })
  })
})

describe('wantsSignInForward', () => {
  it('starts once the tunnel is up and survives restarts, not blocked or stopped tunnels', () => {
    expect(wantsSignInForward(['starting'], false)).toBe(false)
    expect(wantsSignInForward(['connected'], false)).toBe(true)
    expect(wantsSignInForward(['reusing'], false)).toBe(true)
    expect(wantsSignInForward(['reconnecting'], true)).toBe(true)
    expect(wantsSignInForward(['workspace-stopped'], true)).toBe(false)
    expect(wantsSignInForward(['stopped'], true)).toBe(false)
    expect(wantsSignInForward([], true)).toBe(false)
  })
})

type FakeChild = {
  args: string[]
  killed: boolean
  exited: boolean
  line: (text: string) => void
  exit: (exit?: CoderChildExit) => void
}

function harness(excluded: number[] = [16768, 6768]) {
  const children: FakeChild[] = []
  const busy = new Set<number>()
  const logs: string[] = []
  const deps: Pick<CoderTunnelDeps, 'spawn' | 'isListening'> = {
    spawn: (args, events) => {
      const child: FakeChild = {
        args,
        killed: false,
        exited: false,
        line: events.onLine,
        exit: (exit = { code: 1, signal: null }) => {
          if (!child.exited) {
            child.exited = true
            events.onExit(exit)
          }
        }
      }
      children.push(child)
      return {
        pid: children.length,
        kill: () => {
          child.killed = true
          void Promise.resolve().then(() => child.exit({ code: null, signal: 'SIGTERM' }))
        }
      }
    },
    isListening: async (port) => busy.has(port)
  }
  const forwarder = new SignInForwarder(
    'kevin-orca',
    { ...deps, onChange: () => undefined, log: (message) => logs.push(message) },
    new Set(excluded)
  )
  const watchers = () => children.filter((child) => child.args[0] === 'ssh')
  const forwards = () => children.filter((child) => child.args[0] === 'port-forward')
  const live = (list: FakeChild[]) => list.filter((child) => !child.killed && !child.exited)
  return { forwarder, children, busy, logs, watchers, forwards, live }
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

describe('SignInForwarder', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('forwards a pod callback port to the same local port and stops when it closes', async () => {
    const h = harness()
    h.forwarder.start()
    expect(h.watchers()).toHaveLength(1)
    expect(h.watchers()[0].args.slice(0, 4)).toEqual([
      'ssh',
      'kevin-orca',
      '--disable-autostart',
      '--'
    ])

    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    await tick()
    expect(h.forwards().map((child) => child.args)).toEqual([
      ['port-forward', 'kevin-orca', '--tcp', '52125:52125', '--disable-autostart']
    ])
    expect(h.forwarder.snapshot()).toEqual({
      workspace: 'kevin-orca',
      watching: true,
      ports: [{ port: 52125, phase: 'forwarding' }]
    })

    // The heartbeat repeats the same set: nothing new starts.
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    await tick()
    expect(h.forwards()).toHaveLength(1)

    h.watchers()[0].line(ports())
    await tick()
    expect(h.forwards()[0].killed).toBe(true)
    expect(h.forwarder.snapshot().ports).toEqual([])
  })

  it('skips a port in use here and never forwards the tunnel ports', async () => {
    const h = harness()
    h.busy.add(52125)
    h.forwarder.start()
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125'), claudeAt('127.0.0.1:16768')))
    await tick()
    expect(h.forwards()).toHaveLength(0)
    expect(h.forwarder.snapshot().ports).toEqual([{ port: 52125, phase: 'in-use' }])
    // A heartbeat re-checks it without the status flickering.
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    expect(h.forwarder.snapshot().ports).toEqual([{ port: 52125, phase: 'in-use' }])
    await tick()

    // Whoever held it let go: the next report forwards it.
    h.busy.delete(52125)
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125'), claudeAt('127.0.0.1:16768')))
    await tick()
    expect(h.forwards().map((child) => child.args[3])).toEqual(['52125:52125'])
  })

  it('treats a bind failure as in use and retries other exits while the pod port is open', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125'), claudeAt('127.0.0.1:52126')))
    await tick()
    const [first, second] = h.forwards()
    first.line('listen tcp 127.0.0.1:52125: bind: address already in use')
    first.exit()
    second.exit()
    await tick()
    expect(h.forwarder.snapshot().ports).toEqual([
      { port: 52125, phase: 'in-use' },
      { port: 52126, phase: 'failed' }
    ])
    await tick(SIGN_IN_TIMING.forwardRetryMs)
    expect(h.live(h.forwards()).map((child) => child.args[3])).toEqual(['52126:52126'])
  })

  it('starts nothing for a port that closed while it was being checked', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    h.watchers()[0].line(ports())
    await tick()
    expect(h.forwards()).toHaveLength(0)
  })

  it('restarts the watch with backoff, keeping forwards, and restarts a silent watch', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    await tick()
    h.watchers()[0].exit()
    await tick()
    expect(h.forwarder.snapshot().watching).toBe(false)
    expect(h.live(h.forwards())).toHaveLength(1)
    await tick(SIGN_IN_TIMING.watchBackoffBaseMs)
    expect(h.watchers()).toHaveLength(2)

    await tick(SIGN_IN_TIMING.silenceMs)
    expect(h.watchers()[1].killed).toBe(true)
    await tick(SIGN_IN_TIMING.watchBackoffBaseMs * 2)
    expect(h.watchers()).toHaveLength(3)
  })

  it('stop kills the watch and every forward, and nothing restarts', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125'), claudeAt('127.0.0.1:52126')))
    await tick()
    h.forwarder.stop()
    await tick(SIGN_IN_TIMING.watchBackoffMaxMs)
    expect(h.children.every((child) => child.killed)).toBe(true)
    expect(h.children).toHaveLength(3)
  })

  it('never logs coder output', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line('https://example.test/authorize?code=SECRET&state=SECRET')
    h.watchers()[0].line(ports(claudeAt('127.0.0.1:52125')))
    await tick()
    h.forwards()[0].line('GET /callback?code=SECRET&state=SECRET')
    h.forwards()[0].exit()
    await tick()
    expect(h.logs.length).toBeGreaterThan(0)
    expect(h.logs.join('\n')).not.toContain('SECRET')
  })

  it('forwards a tsh SSO callback port the same way', async () => {
    const h = harness()
    h.forwarder.start()
    h.watchers()[0].line(ports(tshAt('127.0.0.1:50088')))
    await tick()
    expect(h.forwards().map((child) => child.args)).toEqual([
      ['port-forward', 'kevin-orca', '--tcp', '50088:50088', '--disable-autostart']
    ])
    h.watchers()[0].line(ports())
    await tick()
    expect(h.forwards()[0].killed).toBe(true)
  })
})
