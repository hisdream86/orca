import { useCallback, useSyncExternalStore } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  FORK_WORKSPACE_IDLE_RPC,
  normalizeWorkspaceIdleHostSnapshot,
  type WorkspaceIdleHostSnapshot
} from '../../../../shared/fork/workspace-idle/workspace-idle-rpc'

/** Minute-level ages need no push; a phone's input shows here within one poll. */
const POLL_MS = 30_000

type HostEntry = {
  target: RuntimeClientTarget
  snapshot: WorkspaceIdleHostSnapshot | null
  subscribers: Set<() => void>
  stopPolling: (() => void) | null
  inFlight: boolean
  /** The host's runtime predates this feature (upstream Orca or an older Orcastra). */
  unsupported: boolean
  /** Seeded by a fixture; never polled. */
  seeded?: true
}

const hosts = new Map<string, HostEntry>()

function hostKey(target: RuntimeClientTarget): string {
  return target.kind === 'local' ? 'local' : `env:${target.environmentId}`
}

async function refresh(entry: HostEntry): Promise<void> {
  if (entry.inFlight || entry.unsupported || entry.seeded) {
    return
  }
  entry.inFlight = true
  try {
    // Background: a poll nobody asked for must not wake an idle host.
    const result = await callRuntimeRpc<unknown>(
      entry.target,
      FORK_WORKSPACE_IDLE_RPC.list,
      undefined,
      {
        background: true
      }
    )
    const next = normalizeWorkspaceIdleHostSnapshot(result)
    // An unchanged answer keeps its identity, so every card need not re-render each poll.
    if (JSON.stringify(next) !== JSON.stringify(entry.snapshot)) {
      entry.snapshot = next
      entry.subscribers.forEach((listener) => listener())
    }
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === 'method_not_found') {
      entry.unsupported = true
      entry.snapshot = null
      entry.subscribers.forEach((listener) => listener())
    }
    // Offline or asleep: keep the last answer and try again next poll.
  } finally {
    entry.inFlight = false
  }
}

function subscribeHost(target: RuntimeClientTarget, listener: () => void): () => void {
  const key = hostKey(target)
  let entry = hosts.get(key)
  if (!entry) {
    entry = {
      target,
      snapshot: null,
      subscribers: new Set(),
      stopPolling: null,
      inFlight: false,
      unsupported: false
    }
    hosts.set(key, entry)
  }
  const host = entry
  host.subscribers.add(listener)
  if (!host.stopPolling) {
    void refresh(host)
    // Hidden windows skip polls and catch up when shown; an unfocused one polls slower.
    host.stopPolling = installWindowVisibilityInterval({
      run: () => void refresh(host),
      intervalMs: POLL_MS,
      slowWhileUnfocused: true
    })
  }
  return () => {
    host.subscribers.delete(listener)
    if (host.subscribers.size === 0 && host.stopPolling) {
      host.stopPolling()
      host.stopPolling = null
    }
  }
}

/** The host's stamps for its workspaces; null while loading, off, or when the host lacks the feature. */
export function useWorkspaceIdleHostSnapshot(
  target: RuntimeClientTarget | null
): WorkspaceIdleHostSnapshot | null {
  const key = target ? hostKey(target) : null
  const subscribe = useCallback(
    (listener: () => void) => (target ? subscribeHost(target, listener) : () => {}),
    [target]
  )
  return useSyncExternalStore(subscribe, () => (key ? (hosts.get(key)?.snapshot ?? null) : null))
}

/** Component fixtures have no runtime; they hand the store a host's answer instead. */
export function seedWorkspaceIdleHostSnapshotForFixtures(
  target: RuntimeClientTarget,
  snapshot: WorkspaceIdleHostSnapshot
): void {
  hosts.set(hostKey(target), {
    target,
    snapshot,
    subscribers: new Set(),
    stopPolling: null,
    inFlight: false,
    unsupported: false,
    seeded: true
  })
}
