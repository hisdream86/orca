/** Runtime RPC methods (CLI and Settings, local or paired); refused to teammates, as unlisted methods are. */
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
