import type { WorkspaceIdleSettings } from './workspace-idle-settings'

/** The idle-color feature's key on `window.orcaFork`; see fork/core/orca-fork-api.ts. */
export type ForkWorkspaceIdleApi = {
  getSettings: () => Promise<WorkspaceIdleSettings>
  updateSettings: (patch: Partial<WorkspaceIdleSettings>) => Promise<WorkspaceIdleSettings>
  /** Fires after any writer changes the settings file; returns an unsubscribe. */
  onSettingsChanged: (listener: (settings: WorkspaceIdleSettings) => void) => () => void
}
