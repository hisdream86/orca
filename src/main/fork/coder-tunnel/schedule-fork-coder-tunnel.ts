import { mainProcessState } from '../../startup/main-process-state'

/** The seam's entry point: loads the supervisor off the startup path. Desktop app only. */
export function startForkCoderTunnel(): void {
  if (mainProcessState.isServeMode) {
    return
  }
  void import('./coder-tunnel-active')
    .then(({ startCoderTunnelService }) => startCoderTunnelService())
    .catch((error: unknown) =>
      console.warn('[coder-tunnel] start failed:', error instanceof Error ? error.message : error)
    )
}
