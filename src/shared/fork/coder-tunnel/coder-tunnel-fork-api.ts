import type { CoderTunnelStatus } from './coder-tunnel-status'

/** The `coderTunnel` key on `window.orcaFork`; see fork/core/orca-fork-api.ts. */
export type ForkCoderTunnelApi = {
  status: () => Promise<CoderTunnelStatus>
  /** Validated in main; rejects with a person-readable message. */
  set: (
    environmentId: string,
    config: { workspace: string; remotePort?: number; localPort: number }
  ) => Promise<CoderTunnelStatus>
  clear: (environmentId: string) => Promise<CoderTunnelStatus>
  /** Retry a scheduled restart now. */
  retry: (environmentId: string) => Promise<CoderTunnelStatus>
  onChanged: (listener: (status: CoderTunnelStatus) => void) => () => void
}
