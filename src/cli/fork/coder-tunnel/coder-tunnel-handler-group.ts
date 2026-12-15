import type { HandlerGroup } from '../../dispatch/handler-group-manifest'

export const FORK_CODER_TUNNEL_HANDLER_GROUP: HandlerGroup = {
  name: 'fork-coder-tunnel',
  keys: ['coder-tunnel status', 'coder-tunnel set', 'coder-tunnel clear'],
  load: async () => (await import('./coder-tunnel-handlers.js')).FORK_CODER_TUNNEL_HANDLERS
}
