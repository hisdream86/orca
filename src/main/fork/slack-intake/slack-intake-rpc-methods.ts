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
      maxAgeHours: z.number(),
      channelProjects: z.record(z.string(), z.string()),
      defaultProject: z.string().nullable(),
      agent: z.string()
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
