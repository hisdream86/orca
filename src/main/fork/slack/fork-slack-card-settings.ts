import { watch, type FSWatcher } from 'node:fs'
import { app, BrowserWindow, type ipcMain } from 'electron'
import { FORK_SLACK_IPC } from '../../../shared/fork/slack/slack-ipc-channels'
import { SLACK_CARD_SETTINGS_FILE_NAME } from '../../../shared/fork/slack/slack-card-settings'
import {
  readSlackCardSettings,
  updateSlackCardSettings
} from '../../../shared/fork/slack/slack-card-settings-store'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

let watcher: FSWatcher | null = null
let pending: ReturnType<typeof setTimeout> | null = null

async function broadcast(userData: string): Promise<void> {
  const settings = await readSlackCardSettings(userData)
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(FORK_SLACK_IPC.cardSettingsChanged, settings)
    }
  }
}

/** The CLI writes the file directly; watching userData carries its writes to open windows. */
function watchSettingsFile(userData: string): void {
  if (watcher) {
    return
  }
  try {
    watcher = watch(userData, (_event, filename) => {
      if (filename?.toString() !== SLACK_CARD_SETTINGS_FILE_NAME) {
        return
      }
      if (pending) {
        clearTimeout(pending)
      }
      pending = setTimeout(() => {
        pending = null
        void broadcast(userData).catch(() => undefined)
      }, 100)
    })
    watcher.on('error', () => {
      watcher?.close()
      watcher = null
    })
    watcher.unref()
  } catch {
    watcher = null
  }
}

export function registerForkSlackCardSettingsHandlers(ipc: IpcRegistrar): void {
  const userData = (): string => app.getPath('userData')
  ipc.handle(FORK_SLACK_IPC.getCardSettings, () => {
    watchSettingsFile(userData())
    return readSlackCardSettings(userData())
  })
  ipc.handle(FORK_SLACK_IPC.updateCardSettings, async (_event, patch: unknown) => {
    const next = await updateSlackCardSettings(userData(), patch)
    await broadcast(userData())
    return next
  })
}
