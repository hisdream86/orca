import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readCoderTunnelSettings } from '../../../shared/fork/coder-tunnel/coder-tunnel-files'
import type { CoderChildExit } from '../../../shared/fork/coder-tunnel/coder-tunnel-policy'
import { CoderTunnelService } from './coder-tunnel-service'

type FakeChild = {
  args: string[]
  killed: boolean
  line: (text: string) => void
  exit: (exit: CoderChildExit) => void
}

let userDataPath: string
let service: CoderTunnelService | null = null

beforeEach(async () => {
  userDataPath = await mkdtemp(join(tmpdir(), 'coder-tunnel-'))
})

afterEach(async () => {
  await service?.stop()
  service = null
  await rm(userDataPath, { recursive: true, force: true })
})

function start() {
  const children: FakeChild[] = []
  const listening = new Set<number>()
  service = new CoderTunnelService({
    userDataPath,
    supervisorDeps: {
      spawn: (args, events) => {
        const child: FakeChild = { args, killed: false, line: events.onLine, exit: events.onExit }
        children.push(child)
        return {
          pid: children.length,
          kill: () => {
            child.killed = true
          }
        }
      },
      isListening: async (port) => listening.has(port),
      workspaceState: async () => 'running'
    },
    broadcast: () => undefined,
    log: () => undefined
  })
  service.start()
  return { service, children, listening }
}

describe('CoderTunnelService', () => {
  it('starts a tunnel for a set environment, stops it when the setting is removed', async () => {
    const { service, children } = start()
    await service.set('env-1', { workspace: 'kevin-orca', localPort: 16768 })
    await vi.waitFor(() => expect(children).toHaveLength(1))
    expect(children[0].args.slice(0, 4)).toEqual([
      'port-forward',
      'kevin-orca',
      '--tcp',
      '16768:6768'
    ])
    expect((await readCoderTunnelSettings(userDataPath)).environments['env-1']).toEqual({
      workspace: 'kevin-orca',
      remotePort: 6768,
      localPort: 16768
    })

    await service.clear('env-1')
    expect(children[0].killed).toBe(true)
    expect(service.status().tunnels).toEqual({})
  })

  it('refuses a local port another environment already forwards', async () => {
    const { service } = start()
    await service.set('env-1', { workspace: 'a', localPort: 16768 })
    await expect(service.set('env-2', { workspace: 'b', localPort: 16768 })).rejects.toThrow(
      /already used/
    )
  })

  it('stops every coder on quit and then lets probes through untouched', async () => {
    const { service, children } = start()
    await service.set('env-1', { workspace: 'a', localPort: 16768 })
    await service.set('env-2', { workspace: 'b', localPort: 16769 })
    await vi.waitFor(() => expect(children).toHaveLength(2))
    await service.stop()
    expect(children.every((child) => child.killed)).toBe(true)
    expect(await service.ensureForProbe('env-1', new AbortController().signal)).toBeNull()
  })

  it('answers a probe with the tunnel state: through when up, its reason when blocked', async () => {
    const { service, children, listening } = start()
    await service.set('env-1', { workspace: 'kevin-orca', localPort: 16768 })
    await vi.waitFor(() => expect(children).toHaveLength(1))
    expect(await service.ensureForProbe('other', new AbortController().signal)).toBeNull()

    children[0].line("You are not logged in. Try logging in using 'coder login <url>'.")
    children[0].exit({ code: 1, signal: null })
    const blocked = await service.ensureForProbe('env-1', new AbortController().signal)
    expect(blocked?.message).toMatch(/not logged in/)

    // Fixed outside Orca (a manual port-forward now listens); Retry picks it up.
    listening.add(16768)
    service.retry('env-1')
    await vi.waitFor(() => expect(service.status().tunnels['env-1'].phase).toBe('reusing'))
    expect(await service.ensureForProbe('env-1', new AbortController().signal)).toBeNull()
  })

  it('forwards pod claude sign-in ports while the tunnel is up, and stops with it', async () => {
    const { service, children, listening } = start()
    listening.add(16768)
    await service.set('env-1', { workspace: 'kevin-orca', localPort: 16768 })
    await vi.waitFor(() => expect(children.map((child) => child.args[0])).toEqual(['ssh']))

    children[0].line(
      'orcastra-signin-ports: 127.0.0.1:52125 0.0.0.0:* users:(("claude",pid=7,fd=21))|'
    )
    await vi.waitFor(() => expect(children).toHaveLength(2))
    expect(children[1].args.slice(0, 4)).toEqual([
      'port-forward',
      'kevin-orca',
      '--tcp',
      '52125:52125'
    ])
    expect(service.status().tunnels['env-1'].signInForward?.ports).toEqual([
      { port: 52125, phase: 'forwarding' }
    ])

    await service.clear('env-1')
    expect(children.every((child) => child.killed)).toBe(true)
  })
})
