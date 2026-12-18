import { forkSlackFlagHelp } from '../slack/slack-reference-specs'
import { forkSlackIntakeFlagHelp } from '../slack-intake/slack-intake-specs'
import { forkCoderTunnelFlagHelp } from '../coder-tunnel/coder-tunnel-specs'

/** Every fork feature's command-scoped flag help; upstream's table answers the rest. */
export function forkFlagHelp(command: string, flag: string): string | undefined {
  return (
    forkSlackFlagHelp(command, flag) ??
    forkSlackIntakeFlagHelp(command, flag) ??
    forkCoderTunnelFlagHelp(command, flag)
  )
}
