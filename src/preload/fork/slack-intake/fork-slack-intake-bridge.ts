import { ipcRenderer } from 'electron'
import { FORK_SLACK_INTAKE_IPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import type { ForkSlackIntakeApi } from '../../../shared/fork/slack-intake/slack-intake-fork-api'

export const forkSlackIntakeBridge: ForkSlackIntakeApi = {
  status: () => ipcRenderer.invoke(FORK_SLACK_INTAKE_IPC.status),
  configure: (patch) => ipcRenderer.invoke(FORK_SLACK_INTAKE_IPC.configure, patch),
  setToken: (token) => ipcRenderer.invoke(FORK_SLACK_INTAKE_IPC.setToken, token),
  clearToken: () => ipcRenderer.invoke(FORK_SLACK_INTAKE_IPC.clearToken),
  pollNow: () => ipcRenderer.invoke(FORK_SLACK_INTAKE_IPC.pollNow)
}
