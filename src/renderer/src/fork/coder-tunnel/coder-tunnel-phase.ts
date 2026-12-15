import {
  isCoderTunnelBlocked,
  isCoderTunnelUp,
  type CoderTunnelPhase
} from '../../../../shared/fork/coder-tunnel/coder-tunnel-status'
import type { CoderTunnelTextKey } from './coder-tunnel-text'

export function coderTunnelDotClass(phase: CoderTunnelPhase): string {
  return isCoderTunnelUp(phase)
    ? 'bg-status-success'
    : isCoderTunnelBlocked(phase)
      ? 'bg-destructive'
      : phase === 'stopped'
        ? 'bg-muted-foreground'
        : 'bg-status-warning'
}

export const CODER_TUNNEL_HINTS: Partial<Record<CoderTunnelPhase, CoderTunnelTextKey>> = {
  'workspace-stopped': 'hint.workspace-stopped',
  'not-logged-in': 'hint.not-logged-in',
  'coder-missing': 'hint.coder-missing',
  reusing: 'hint.reusing'
}
