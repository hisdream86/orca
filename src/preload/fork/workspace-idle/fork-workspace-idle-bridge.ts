import { ipcRenderer } from 'electron'
import { FORK_WORKSPACE_IDLE_IPC } from '../../../shared/fork/workspace-idle/workspace-idle-ipc-channels'
import type { ForkWorkspaceIdleApi } from '../../../shared/fork/workspace-idle/workspace-idle-fork-api'
import type { WorkspaceIdleSettings } from '../../../shared/fork/workspace-idle/workspace-idle-settings'

export const forkWorkspaceIdleBridge: ForkWorkspaceIdleApi = {
  getSettings: () => ipcRenderer.invoke(FORK_WORKSPACE_IDLE_IPC.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(FORK_WORKSPACE_IDLE_IPC.updateSettings, patch),
  onSettingsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: WorkspaceIdleSettings): void =>
      listener(settings)
    ipcRenderer.on(FORK_WORKSPACE_IDLE_IPC.settingsChanged, handler)
    return () => {
      ipcRenderer.removeListener(FORK_WORKSPACE_IDLE_IPC.settingsChanged, handler)
    }
  }
}
