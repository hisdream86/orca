import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../../arguments/flags'
import { printResult } from '../../output/command-result-output'
import { RuntimeClientError } from '../../runtime/connection/types'
import { getDefaultUserDataPath } from '../../runtime/profile/metadata'
import { resolveEnvironment } from '../../runtime/pairing/environments'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  readCoderTunnelSettings,
  readCoderTunnelStatusFile,
  writeCoderTunnelSettings
} from '../../../shared/fork/coder-tunnel/coder-tunnel-files'
import {
  coderTunnelPortOwner,
  validateCoderTunnelConfig,
  type CoderTunnelConfig
} from '../../../shared/fork/coder-tunnel/coder-tunnel-settings'
import {
  describeCoderTunnelPhase,
  describeSignInPorts,
  type CoderTunnelState
} from '../../../shared/fork/coder-tunnel/coder-tunnel-status'

type CoderTunnelRow = {
  environmentId: string
  name: string | null
  config: CoderTunnelConfig
  state: CoderTunnelState | null
}

type CoderTunnelListing = {
  /** False when no desktop app is running on this profile to keep tunnels open. */
  supervising: boolean
  tunnels: CoderTunnelRow[]
}

function local<T>(result: T) {
  return { id: 'local', ok: true as const, result, _meta: { runtimeId: 'local' } }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists but belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

async function listing(userDataPath: string): Promise<CoderTunnelListing> {
  const [settings, statusFile, environments] = await Promise.all([
    readCoderTunnelSettings(userDataPath),
    readCoderTunnelStatusFile(userDataPath),
    listEnvironments(userDataPath).catch(() => [])
  ])
  const supervising = Boolean(statusFile && statusFile.pid > 0 && alive(statusFile.pid))
  const names = new Map<string, string>(
    environments.map((environment): [string, string] => [environment.id, environment.name])
  )
  return {
    supervising,
    tunnels: Object.entries(settings.environments).map(([environmentId, config]) => ({
      environmentId,
      name: names.get(environmentId) ?? null,
      config,
      state: supervising ? (statusFile?.tunnels[environmentId] ?? null) : null
    }))
  }
}

export function formatListing(result: CoderTunnelListing): string {
  if (result.tunnels.length === 0) {
    return 'No saved server opens through Coder. Set one with `orca coder-tunnel set <server> --workspace <name> --local-port <port>`.'
  }
  const lines = result.supervising
    ? []
    : ['The desktop app is not running; tunnels open when it starts.']
  for (const row of result.tunnels) {
    const { workspace, localPort, remotePort } = row.config
    lines.push(
      `${row.name ?? row.environmentId}: coder port-forward ${workspace} --tcp ${localPort}:${remotePort}`
    )
    if (row.state) {
      lines.push(`  state: ${row.state.phase} (${describeCoderTunnelPhase(row.state)})`)
      if (row.state.lastError) {
        lines.push(`  last error: ${row.state.lastError}`)
      }
      const signIn = describeSignInPorts(row.state.signInForward)
      if (signIn) {
        lines.push(`  sign-in forward: ${signIn}`)
      }
    }
  }
  return lines.join('\n')
}

function port(context: HandlerContext, name: string): number | undefined {
  const value = getOptionalStringFlag(context.flags, name)
  if (value === undefined) {
    return undefined
  }
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new RuntimeClientError('invalid_argument', `--${name} must be a port from 1 to 65535`)
  }
  return number
}

function invalid(error: unknown): never {
  throw new RuntimeClientError(
    'invalid_argument',
    error instanceof Error ? error.message : String(error)
  )
}

/** `orca coder-tunnel ...` works on this computer's profile files, like `orca environment add`. */
export const FORK_CODER_TUNNEL_HANDLERS: Record<string, CommandHandler> = {
  'coder-tunnel status': async ({ json }) => {
    printResult(local(await listing(getDefaultUserDataPath())), json, formatListing)
  },
  'coder-tunnel set': async (context) => {
    const userDataPath = getDefaultUserDataPath()
    const environment = await resolveEnvironment(
      userDataPath,
      getRequiredStringFlag(context.flags, 'server')
    )
    let config: CoderTunnelConfig
    try {
      config = validateCoderTunnelConfig({
        workspace: getRequiredStringFlag(context.flags, 'workspace'),
        remotePort: port(context, 'remote-port'),
        localPort: port(context, 'local-port')
      })
    } catch (error) {
      invalid(error)
    }
    const current = await readCoderTunnelSettings(userDataPath)
    const owner = coderTunnelPortOwner(current, config.localPort, environment.id)
    if (owner) {
      invalid(`Local port ${config.localPort} is already used by environment ${owner}.`)
    }
    await writeCoderTunnelSettings(userDataPath, {
      environments: { ...current.environments, [environment.id]: config }
    })
    printResult(local(await listing(userDataPath)), context.json, formatListing)
  },
  'coder-tunnel clear': async (context) => {
    const userDataPath = getDefaultUserDataPath()
    const environment = await resolveEnvironment(
      userDataPath,
      getRequiredStringFlag(context.flags, 'server')
    )
    const current = await readCoderTunnelSettings(userDataPath)
    const { [environment.id]: _removed, ...rest } = current.environments
    await writeCoderTunnelSettings(userDataPath, { environments: rest })
    printResult(local(await listing(userDataPath)), context.json, formatListing)
  }
}
