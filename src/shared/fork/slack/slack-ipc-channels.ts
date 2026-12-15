/** IPC between the fork's preload bridge and main; never part of upstream's channel lists. */
export const FORK_SLACK_IPC = {
  openThreadInApp: 'fork:slack:openThreadInApp',
  getTeamIds: 'fork:slack:getTeamIds',
  setTeamIds: 'fork:slack:setTeamIds'
} as const
