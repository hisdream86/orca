import { contextBridge } from 'electron'
import type { OrcaForkApi } from '../../../shared/fork/core/orca-fork-api'
import { forkSlackBridge } from '../slack/fork-slack-bridge'
import { forkCoderTunnelBridge } from '../coder-tunnel/fork-coder-tunnel-bridge'
import { forkWorkspaceIdleBridge } from '../workspace-idle/fork-workspace-idle-bridge'

/** The only place `window.orcaFork` is exposed; exposeInMainWorld cannot be called twice for one key. */
const orcaFork: OrcaForkApi = {
  slack: forkSlackBridge,
  coderTunnel: forkCoderTunnelBridge,
  workspaceIdle: forkWorkspaceIdleBridge
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('orcaFork', orcaFork)
  } catch (error) {
    console.error(error)
  }
} else {
  window.orcaFork = orcaFork
}
