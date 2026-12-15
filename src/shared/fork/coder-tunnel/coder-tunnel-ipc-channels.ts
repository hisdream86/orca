/** IPC between the fork's preload bridge and main; never part of upstream's channel lists. */
export const FORK_CODER_TUNNEL_IPC = {
  status: 'fork:coder-tunnel:status',
  set: 'fork:coder-tunnel:set',
  clear: 'fork:coder-tunnel:clear',
  retry: 'fork:coder-tunnel:retry',
  /** main -> renderer: a CoderTunnelStatus after any change. */
  changed: 'fork:coder-tunnel:changed'
} as const
