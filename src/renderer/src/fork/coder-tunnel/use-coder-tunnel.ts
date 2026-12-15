import { useSyncExternalStore } from 'react'
import type { CoderTunnelConfig } from '../../../../shared/fork/coder-tunnel/coder-tunnel-settings'
import type {
  CoderTunnelState,
  CoderTunnelStatus
} from '../../../../shared/fork/coder-tunnel/coder-tunnel-status'

// One subscription for every server row: main pushes the whole status on each change.
let current: CoderTunnelStatus | null = null
const listeners = new Set<() => void>()
let unsubscribe: (() => void) | null = null

function publish(next: CoderTunnelStatus): void {
  current = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.orcaFork?.coderTunnel
  if (api && !unsubscribe) {
    unsubscribe = api.onChanged(publish)
    void api
      .status()
      .then(publish)
      .catch(() => undefined)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}

export function publishCoderTunnelStatus(next: CoderTunnelStatus): void {
  publish(next)
}

export function useCoderTunnel(environmentId: string): {
  config: CoderTunnelConfig | null
  state: CoderTunnelState | null
  supervising: boolean
} {
  const status = useSyncExternalStore(subscribe, () => current)
  return {
    config: status?.settings.environments[environmentId] ?? null,
    state: status?.tunnels[environmentId] ?? null,
    supervising: status?.supervising ?? false
  }
}
