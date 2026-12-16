/** IPC between the fork's preload bridge and main; never part of upstream's channel lists. */
export const FORK_WORKSPACE_IDLE_IPC = {
  getSettings: 'fork:workspace-idle:getSettings',
  updateSettings: 'fork:workspace-idle:updateSettings',
  settingsChanged: 'fork:workspace-idle:settingsChanged'
} as const
