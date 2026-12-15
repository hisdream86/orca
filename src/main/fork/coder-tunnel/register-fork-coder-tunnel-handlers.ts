import { app, ipcMain } from 'electron'
import { FORK_CODER_TUNNEL_IPC } from '../../../shared/fork/coder-tunnel/coder-tunnel-ipc-channels'
import type { CoderTunnelStatus } from '../../../shared/fork/coder-tunnel/coder-tunnel-status'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

function requireString(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    throw new Error('Missing environment id.')
  }
  return value
}

/** Desktop Settings bridge; the single upstream seam is one call in registerCoreHandlers. */
export function registerForkCoderTunnelHandlers(ipc: IpcRegistrar = ipcMain): void {
  // Loaded on first use, off the startup path.
  const load = () => import('./coder-tunnel-active')
  const running = async () => {
    const service = (await load()).activeCoderTunnelService()
    if (!service) {
      throw new Error('Coder tunnels run only in the desktop app.')
    }
    return service
  }
  ipc.handle(FORK_CODER_TUNNEL_IPC.status, async (): Promise<CoderTunnelStatus> =>
    (await load()).coderTunnelStatus(app.getPath('userData'))
  )
  ipc.handle(FORK_CODER_TUNNEL_IPC.set, async (_event, environmentId: unknown, config: unknown) =>
    (await running()).set(
      requireString(environmentId),
      config !== null && typeof config === 'object'
        ? Object.fromEntries(Object.entries(config))
        : {}
    )
  )
  ipc.handle(FORK_CODER_TUNNEL_IPC.clear, async (_event, environmentId: unknown) =>
    (await running()).clear(requireString(environmentId))
  )
  ipc.handle(FORK_CODER_TUNNEL_IPC.retry, async (_event, environmentId: unknown) =>
    (await running()).retry(requireString(environmentId))
  )
}
