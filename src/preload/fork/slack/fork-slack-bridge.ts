import { ipcRenderer } from 'electron'
import { FORK_SLACK_IPC } from '../../../shared/fork/slack/slack-ipc-channels'
import type { ForkSlackApi } from '../../../shared/fork/slack/slack-fork-api'

export const forkSlackBridge: ForkSlackApi = {
  openThreadInApp: (url) => ipcRenderer.invoke(FORK_SLACK_IPC.openThreadInApp, url),
  getTeamIds: () => ipcRenderer.invoke(FORK_SLACK_IPC.getTeamIds),
  setTeamIds: (teamIds) => ipcRenderer.invoke(FORK_SLACK_IPC.setTeamIds, teamIds)
}
