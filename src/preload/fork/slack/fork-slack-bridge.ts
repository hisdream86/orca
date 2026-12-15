import { ipcRenderer } from 'electron'
import { FORK_SLACK_IPC } from '../../../shared/fork/slack/slack-ipc-channels'
import type { ForkSlackApi } from '../../../shared/fork/slack/slack-fork-api'
import type { SlackCardSettings } from '../../../shared/fork/slack/slack-card-settings'

export const forkSlackBridge: ForkSlackApi = {
  openThreadInApp: (url) => ipcRenderer.invoke(FORK_SLACK_IPC.openThreadInApp, url),
  getTeamIds: () => ipcRenderer.invoke(FORK_SLACK_IPC.getTeamIds),
  setTeamIds: (teamIds) => ipcRenderer.invoke(FORK_SLACK_IPC.setTeamIds, teamIds),
  getCardSettings: () => ipcRenderer.invoke(FORK_SLACK_IPC.getCardSettings),
  updateCardSettings: (patch) => ipcRenderer.invoke(FORK_SLACK_IPC.updateCardSettings, patch),
  onCardSettingsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: SlackCardSettings): void =>
      listener(settings)
    ipcRenderer.on(FORK_SLACK_IPC.cardSettingsChanged, handler)
    return () => {
      ipcRenderer.removeListener(FORK_SLACK_IPC.cardSettingsChanged, handler)
    }
  }
}
