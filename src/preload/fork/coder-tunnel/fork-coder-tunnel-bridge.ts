import { ipcRenderer, type IpcRendererEvent } from 'electron'
import { FORK_CODER_TUNNEL_IPC } from '../../../shared/fork/coder-tunnel/coder-tunnel-ipc-channels'
import type { ForkCoderTunnelApi } from '../../../shared/fork/coder-tunnel/coder-tunnel-fork-api'
import type { CoderTunnelStatus } from '../../../shared/fork/coder-tunnel/coder-tunnel-status'

export const forkCoderTunnelBridge: ForkCoderTunnelApi = {
  status: () => ipcRenderer.invoke(FORK_CODER_TUNNEL_IPC.status),
  set: (environmentId, config) =>
    ipcRenderer.invoke(FORK_CODER_TUNNEL_IPC.set, environmentId, config),
  clear: (environmentId) => ipcRenderer.invoke(FORK_CODER_TUNNEL_IPC.clear, environmentId),
  retry: (environmentId) => ipcRenderer.invoke(FORK_CODER_TUNNEL_IPC.retry, environmentId),
  onChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, status: CoderTunnelStatus): void => listener(status)
    ipcRenderer.on(FORK_CODER_TUNNEL_IPC.changed, handler)
    return () => {
      ipcRenderer.removeListener(FORK_CODER_TUNNEL_IPC.changed, handler)
    }
  }
}
