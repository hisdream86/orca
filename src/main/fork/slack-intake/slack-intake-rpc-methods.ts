import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { defineMethod } from '../../runtime/rpc/core'
import { FORK_SLACK_INTAKE_RPC } from '../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import { forkSlackIntakeControl } from './start-fork-slack-intake'

const SettingsPatch = lazyZodSchema(() =>
  z
    .object({
      enabled: z.boolean(),
      pollIntervalSeconds: z.number(),
      excludeUserIds: z.array(z.string()),
      relayBotIds: z.array(z.string().max(40)).max(100),
      addRelayBotIds: z.array(z.string().max(40)).max(100),
      removeRelayBotIds: z.array(z.string().max(40)).max(100),
      maxAgeHours: z.number(),
      handoffBot: z.string().max(200),
      kinds: z.array(z.string()),
      // null clears the schedule; the runtime normalizes the fields given.
      schedule: z
        .object({
          timezone: z.string().max(100),
          defaultIntervalSeconds: z.number(),
          windows: z
            .array(
              z.object({
                days: z.array(z.number()).max(7),
                start: z.string().max(5),
                end: z.string().max(5),
                intervalSeconds: z.number()
              })
            )
            .max(8),
          holidays: z.enum(['kr', 'none'])
        })
        .partial()
        .nullable()
    })
    .partial()
)

const TokenSet = lazyZodSchema(() => z.object({ token: z.string().min(1).max(500) }))

/** Runtime RPC for `orca slack-intake …`, local or on a paired server. Unlisted for teammates, so refused. */
export const FORK_SLACK_INTAKE_METHODS = [
  defineMethod({
    name: FORK_SLACK_INTAKE_RPC.status,
    permission: 'settings-write',
    share: 'not-shared',
    params: null,
    handler: async () => forkSlackIntakeControl().status()
  }),
  defineMethod({
    name: FORK_SLACK_INTAKE_RPC.configure,
    permission: 'settings-write',
    share: 'not-shared',
    params: SettingsPatch,
    handler: async (params) => forkSlackIntakeControl().configure(params)
  }),
  defineMethod({
    name: FORK_SLACK_INTAKE_RPC.setToken,
    permission: 'accounts-admin',
    share: 'not-shared',
    params: TokenSet,
    handler: async (params) => forkSlackIntakeControl().setToken(params.token)
  }),
  defineMethod({
    name: FORK_SLACK_INTAKE_RPC.clearToken,
    permission: 'accounts-admin',
    share: 'not-shared',
    params: null,
    handler: async () => forkSlackIntakeControl().clearToken()
  }),
  defineMethod({
    name: FORK_SLACK_INTAKE_RPC.pollNow,
    permission: 'settings-write',
    share: 'not-shared',
    params: null,
    handler: async () => forkSlackIntakeControl().pollNow()
  })
]
