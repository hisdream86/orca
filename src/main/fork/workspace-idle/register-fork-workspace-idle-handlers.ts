import { app, BrowserWindow, ipcMain } from 'electron'
import { FORK_WORKSPACE_IDLE_IPC } from '../../../shared/fork/workspace-idle/workspace-idle-ipc-channels'
import {
  readWorkspaceIdleSettings,
  updateWorkspaceIdleSettings
} from '../../../shared/fork/workspace-idle/workspace-idle-settings-store'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

/** Display settings for this computer's sidebar; the single upstream seam is one call in registerCoreHandlers. */
export function registerForkWorkspaceIdleHandlers(ipc: IpcRegistrar = ipcMain): void {
  const userData = (): string => app.getPath('userData')
  ipc.handle(FORK_WORKSPACE_IDLE_IPC.getSettings, () => readWorkspaceIdleSettings(userData()))
  ipc.handle(FORK_WORKSPACE_IDLE_IPC.updateSettings, async (_event, patch: unknown) => {
    const next = await updateWorkspaceIdleSettings(userData(), patch)
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(FORK_WORKSPACE_IDLE_IPC.settingsChanged, next)
      }
    }
    return next
  })
}
