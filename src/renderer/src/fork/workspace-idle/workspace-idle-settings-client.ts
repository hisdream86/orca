import { useSyncExternalStore } from 'react'
import {
  DEFAULT_WORKSPACE_IDLE_SETTINGS,
  type WorkspaceIdleSettings
} from '../../../../shared/fork/workspace-idle/workspace-idle-settings'

// Null until main answers, so rows never flash a tint the owner turned off.
let current: WorkspaceIdleSettings | null = null
let started = false
const listeners = new Set<() => void>()

function publish(next: WorkspaceIdleSettings): void {
  current = next
  listeners.forEach((listener) => listener())
}

function start(): void {
  if (started) {
    return
  }
  started = true
  const api = window.orcaFork?.workspaceIdle
  if (!api) {
    // The web client has no fork settings file; it shows the default.
    publish(DEFAULT_WORKSPACE_IDLE_SETTINGS)
    return
  }
  api.onSettingsChanged(publish)
  void api
    .getSettings()
    .then(publish)
    .catch(() => publish(DEFAULT_WORKSPACE_IDLE_SETTINGS))
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useWorkspaceIdleSettings(): WorkspaceIdleSettings | null {
  return useSyncExternalStore(subscribe, () => current)
}

export async function updateWorkspaceIdleSettings(
  patch: Partial<WorkspaceIdleSettings>
): Promise<void> {
  const api = window.orcaFork?.workspaceIdle
  if (api) {
    publish(await api.updateSettings(patch))
  }
}
