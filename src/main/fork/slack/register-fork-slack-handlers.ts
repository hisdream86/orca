import { app, ipcMain, shell } from 'electron'
import { FORK_SLACK_IPC } from '../../../shared/fork/slack/slack-ipc-channels'
import {
  readSlackTeamIds,
  writeSlackTeamIds
} from '../../../shared/fork/slack/slack-team-ids-store'
import { slackThreadAppDeepLink } from '../../../shared/fork/slack/slack-thread-url'
import { registerForkSlackCardSettingsHandlers } from './fork-slack-card-settings'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

/** Fork-only main handlers; the single upstream seam is one call in registerCoreHandlers. */
export function registerForkSlackHandlers(ipc: IpcRegistrar = ipcMain): void {
  const userData = (): string => app.getPath('userData')
  // False tells the renderer to fall back to the https link in the system browser.
  ipc.handle(FORK_SLACK_IPC.openThreadInApp, async (_event, url: unknown): Promise<boolean> => {
    const deepLink =
      typeof url === 'string'
        ? slackThreadAppDeepLink(url, await readSlackTeamIds(userData()))
        : null
    if (!deepLink || !app.getApplicationNameForProtocol(deepLink)) {
      return false
    }
    try {
      await shell.openExternal(deepLink)
      return true
    } catch {
      return false
    }
  })
  ipc.handle(FORK_SLACK_IPC.getTeamIds, () => readSlackTeamIds(userData()))
  ipc.handle(FORK_SLACK_IPC.setTeamIds, (_event, teamIds: unknown) =>
    writeSlackTeamIds(userData(), teamIds)
  )
  registerForkSlackCardSettingsHandlers(ipc)
}
