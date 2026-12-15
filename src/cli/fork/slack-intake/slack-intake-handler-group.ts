import type { HandlerGroup } from '../../dispatch/handler-group-manifest'

export const FORK_SLACK_INTAKE_HANDLER_GROUP: HandlerGroup = {
  name: 'fork-slack-intake',
  keys: [
    'slack-intake status',
    'slack-intake enable',
    'slack-intake disable',
    'slack-intake set',
    'slack-intake map',
    'slack-intake unmap',
    'slack-intake token set',
    'slack-intake token clear',
    'slack-intake poll'
  ],
  load: async () => (await import('./slack-intake-handlers.js')).FORK_SLACK_INTAKE_HANDLERS
}
