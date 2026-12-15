import { app, ipcMain } from 'electron'
import { FORK_SLACK_INTAKE_IPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

/** Desktop Settings bridge; the single upstream seam is one call in registerCoreHandlers. */
export function registerForkSlackIntakeHandlers(ipc: IpcRegistrar = ipcMain): void {
  // Loaded on first use, off the startup path.
  const control = async () =>
    (await import('./start-fork-slack-intake')).forkSlackIntakeControl(app.getPath('userData'))
  ipc.handle(FORK_SLACK_INTAKE_IPC.status, async () => (await control()).status())
  ipc.handle(FORK_SLACK_INTAKE_IPC.configure, async (_event, patch: unknown) =>
    (await control()).configure(patch)
  )
  ipc.handle(FORK_SLACK_INTAKE_IPC.setToken, async (_event, token: unknown) =>
    (await control()).setToken(typeof token === 'string' ? token : '')
  )
  ipc.handle(FORK_SLACK_INTAKE_IPC.clearToken, async () => (await control()).clearToken())
  ipc.handle(FORK_SLACK_INTAKE_IPC.pollNow, async () => (await control()).pollNow())
}
