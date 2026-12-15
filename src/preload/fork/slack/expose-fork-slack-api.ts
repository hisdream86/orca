import { contextBridge, ipcRenderer } from 'electron'
import { FORK_SLACK_IPC } from '../../../shared/fork/slack/slack-ipc-channels'
import type { OrcaForkApi } from '../../../shared/fork/slack/slack-fork-api'

const orcaFork: OrcaForkApi = {
  slack: {
    openThreadInApp: (url) => ipcRenderer.invoke(FORK_SLACK_IPC.openThreadInApp, url),
    getTeamIds: () => ipcRenderer.invoke(FORK_SLACK_IPC.getTeamIds),
    setTeamIds: (teamIds) => ipcRenderer.invoke(FORK_SLACK_IPC.setTeamIds, teamIds)
  }
}

// Exposed as its own global so upstream's PreloadApi shape never changes.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('orcaFork', orcaFork)
  } catch (error) {
    console.error(error)
  }
} else {
  window.orcaFork = orcaFork
}
