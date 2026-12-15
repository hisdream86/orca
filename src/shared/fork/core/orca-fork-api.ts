import type { ForkSlackApi } from '../slack/slack-fork-api'
import type { ForkCoderTunnelApi } from '../coder-tunnel/coder-tunnel-fork-api'

/** What the fork's preload exposes as `window.orcaFork`, beside upstream's `window.api`: one key per feature. */
export type OrcaForkApi = {
  slack: ForkSlackApi
  coderTunnel: ForkCoderTunnelApi
}

declare global {
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declaration merging requires interface
  interface Window {
    /** Desktop only; absent in the web client, whose callers fall back to upstream behavior. */
    orcaFork?: OrcaForkApi
  }
}
