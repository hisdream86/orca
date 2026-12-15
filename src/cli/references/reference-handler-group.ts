import type { HandlerGroup } from '../dispatch/handler-group-manifest'
// fork(slack): fork reference commands.
import { FORK_SLACK_REFERENCE_KEYS } from '../fork/slack/slack-reference-keys'

export const REFERENCE_HANDLER_GROUP: HandlerGroup = {
  name: 'reference',
  keys: [
    'reference list',
    'reference add',
    'reference remove',
    'reference find',
    ...FORK_SLACK_REFERENCE_KEYS // fork(slack)
  ],
  // fork(slack): wraps upstream's handlers with the fork's label/list/team commands.
  load: async () =>
    (await import('../fork/slack/slack-reference-handlers.js')).withForkSlackReferenceHandlers(
      (await import('./reference.js')).REFERENCE_HANDLERS
    )
}
