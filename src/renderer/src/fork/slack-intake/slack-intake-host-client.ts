import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { FORK_SLACK_INTAKE_RPC } from '../../../../shared/fork/slack-intake/slack-intake-ipc-channels'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { normalizeSlackIntakeSettings } from '../../../../shared/fork/slack-intake/slack-intake-settings'

export type SlackIntakeHostClient = {
  /** `background`: a refresh nobody asked for, which must not wake an idle host. */
  status: (options?: { background?: boolean }) => Promise<SlackIntakeStatus>
  /** A partial SlackIntakeSettingsPatch; the runtime normalizes it. */
  configure: (patch: Record<string, unknown>) => Promise<SlackIntakeStatus>
  setToken: (token: string) => Promise<SlackIntakeStatus>
  clearToken: () => Promise<SlackIntakeStatus>
  pollNow: () => Promise<SlackIntakeStatus>
}

/** Slack intake on one runtime, through the RPC `orca slack-intake` uses: this computer's or a paired host's. */
export function slackIntakeHostClient(target: RuntimeClientTarget): SlackIntakeHostClient {
  // A host on another Orcastra build may send another settings shape; fill it to this build's.
  const call = async (method: string, params?: unknown, background?: boolean) => {
    const status = await callRuntimeRpc<SlackIntakeStatus>(
      target,
      method,
      params,
      background ? { background } : {}
    )
    return { ...status, settings: normalizeSlackIntakeSettings(status.settings) }
  }
  return {
    status: (options) => call(FORK_SLACK_INTAKE_RPC.status, undefined, options?.background),
    configure: (patch) => call(FORK_SLACK_INTAKE_RPC.configure, patch),
    setToken: (token) => call(FORK_SLACK_INTAKE_RPC.setToken, { token }),
    clearToken: () => call(FORK_SLACK_INTAKE_RPC.clearToken),
    pollNow: () => call(FORK_SLACK_INTAKE_RPC.pollNow)
  }
}

/** The host's runtime is not an Orcastra build, so it has no Slack intake to edit. */
export function isSlackIntakeMissingOnHost(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && error.code === 'method_not_found'
}
