/** IPC between the fork's preload bridge and main; never part of upstream's channel lists. */
export const FORK_SLACK_INTAKE_IPC = {
  status: 'fork:slack-intake:status',
  configure: 'fork:slack-intake:configure',
  setToken: 'fork:slack-intake:setToken',
  clearToken: 'fork:slack-intake:clearToken',
  pollNow: 'fork:slack-intake:pollNow'
} as const

/** Runtime RPC methods (CLI and paired clients); refused to teammates, as unlisted methods are. */
export const FORK_SLACK_INTAKE_RPC = {
  status: 'forkSlackIntake.status',
  configure: 'forkSlackIntake.configure',
  setToken: 'forkSlackIntake.setToken',
  clearToken: 'forkSlackIntake.clearToken',
  pollNow: 'forkSlackIntake.pollNow'
} as const

/** Methods whose params schema lives in the fork, outside the generated shared RPC catalog. */
export type ForkSlackIntakeUncataloguedRpcMethod =
  | typeof FORK_SLACK_INTAKE_RPC.configure
  | typeof FORK_SLACK_INTAKE_RPC.setToken
