import { runProcess, spawnProcess } from '@orca/process-host'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  coderWorkspaceStateFromList,
  isCoderNotLoggedInOutput,
  type CoderWorkspaceState
} from '../../../shared/fork/coder-tunnel/coder-tunnel-output'
import type { CoderTunnelDeps } from '../../../shared/fork/coder-tunnel/coder-tunnel-policy'

/** A Finder-launched app inherits launchd's short PATH; also look where coder's installers put it. */
function coderEnv(): NodeJS.ProcessEnv {
  if (process.platform === 'win32') {
    return process.env
  }
  const home = homedir()
  const extra = [
    '/usr/local/bin',
    '/opt/homebrew/bin',
    join(home, '.local', 'bin'),
    join(home, 'bin')
  ]
  const path = [process.env.PATH ?? '', ...extra].filter(Boolean).join(delimiter)
  return { ...process.env, PATH: path }
}

/** After closing a held stdin, how long coder gets to end the remote session itself. */
const HELD_STDIN_KILL_MS = 2_000

export const spawnCoder: CoderTunnelDeps['spawn'] = (args, events, options) => {
  let done = false
  const finish = (exit: Parameters<typeof events.onExit>[0]): void => {
    if (!done) {
      done = true
      events.onExit(exit)
    }
  }
  const start = () => spawnProcess({ program: 'coder', args, env: coderEnv(), stdio: 'pipe' })
  let child: ReturnType<typeof start>
  try {
    child = start()
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : String(error)
    finish({ code: null, signal: null, spawnError: code })
    return { pid: null, kill: () => undefined }
  }
  if (!options?.holdStdin) {
    child.stdin.end()
  }
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    // An unhandled stream error would crash main.
    stream.on('error', () => undefined)
  }
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', events.onLine)
  }
  child.once('error', (error: NodeJS.ErrnoException) => {
    // Spawn failures emit only `error`; a running child that fails later also closes.
    if (child.pid === undefined) {
      finish({ code: null, signal: null, spawnError: error.code ?? error.message })
    }
  })
  child.once('close', (code, signal) => finish({ code, signal }))
  return {
    pid: child.pid ?? null,
    kill: () => {
      const running = (): boolean => child.exitCode === null && child.signalCode === null
      if (!options?.holdStdin) {
        if (running()) {
          child.kill()
        }
        return
      }
      child.stdin.end()
      setTimeout(() => {
        if (running()) {
          child.kill()
        }
      }, HELD_STDIN_KILL_MS).unref()
    }
  }
}

export function isLocalPortListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const settle = (listening: boolean): void => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(1_000, () => settle(false))
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })
}

export function coderWorkspaceState(workspace: string): Promise<CoderWorkspaceState> {
  const owner = workspace.includes('/') ? workspace.split('/', 1)[0] : null
  const args = ['list', '-o', 'json', ...(owner ? ['--search', `owner:${owner}`] : [])]
  return runProcess({
    program: 'coder',
    args,
    env: coderEnv(),
    timeoutMs: 15_000,
    maxOutputBytes: 8 * 1024 * 1024
  }).then(
    (result) =>
      result.code === 0
        ? coderWorkspaceStateFromList(result.stdout, workspace)
        : isCoderNotLoggedInOutput(`${result.stderr}\n${result.stdout}`)
          ? 'not-logged-in'
          : 'unknown',
    () => 'unknown'
  )
}
