import { BrowserWindow } from 'electron'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { readCoderTunnelSettings } from '../../../shared/fork/coder-tunnel/coder-tunnel-files'
import { FORK_CODER_TUNNEL_IPC } from '../../../shared/fork/coder-tunnel/coder-tunnel-ipc-channels'
import type { CoderTunnelStatus } from '../../../shared/fork/coder-tunnel/coder-tunnel-status'
import { onRuntimeEnvironmentRemoved } from '../../ipc/runtime-environments/catalog/runtime-environment-removal-hooks'
import { onRuntimeEnvironmentStatusPublished } from '../../ipc/runtime-environments/status/runtime-environment-status-owner'
import { setActiveCoderTunnelGate } from './coder-tunnel-gate'
import { coderWorkspaceState, isLocalPortListening, spawnCoder } from './coder-tunnel-process'
import { CoderTunnelService } from './coder-tunnel-service'

let service: CoderTunnelService | null = null

export function activeCoderTunnelService(): CoderTunnelService | null {
  return service
}

function broadcast(status: CoderTunnelStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(FORK_CODER_TUNNEL_IPC.changed, status)
    }
  }
}

/** Desktop app only: keep each "Open through Coder" environment's port-forward up while it runs. */
export function startCoderTunnelService(): void {
  if (service) {
    return
  }
  const environment = getAppEnvironment()
  const started = new CoderTunnelService({
    userDataPath: environment.getPath('userData'),
    supervisorDeps: {
      spawn: spawnCoder,
      isListening: isLocalPortListening,
      workspaceState: coderWorkspaceState
    },
    broadcast
  })
  service = started
  setActiveCoderTunnelGate(started)
  const stopStatus = onRuntimeEnvironmentStatusPublished((snapshot) => {
    if (snapshot.verification === 'verified') {
      started.noteReachability(snapshot.environmentId, true)
    } else if (snapshot.verification === 'unavailable') {
      started.noteReachability(snapshot.environmentId, false)
    }
  })
  const stopRemoved = onRuntimeEnvironmentRemoved((environmentId) => {
    void started.forgetEnvironment(environmentId)
  })
  // The coder children die with the app: no tunnel outlives it, and nothing starts at login.
  environment.onWillQuit(() => {
    stopStatus()
    stopRemoved()
    setActiveCoderTunnelGate(null)
    void started.stop()
    service = null
  })
  started.start()
}

/** Settings reads still work where no service runs (it reports `supervising: false`). */
export async function coderTunnelStatus(userDataPath: string): Promise<CoderTunnelStatus> {
  return (
    service?.status() ?? {
      settings: await readCoderTunnelSettings(userDataPath),
      supervising: false,
      tunnels: {}
    }
  )
}
