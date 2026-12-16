import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  isCoderTunnelUp,
  type CoderTunnelPhase
} from '../../../../shared/fork/coder-tunnel/coder-tunnel-status'
import { coderTunnelDotClass } from './coder-tunnel-phase'
import { signInPortsText, useCoderTunnelText } from './coder-tunnel-text'
import { useCoderTunnel } from './use-coder-tunnel'

/** Beside a saved server's name: its Coder tunnel state. Renders nothing for other rows. */
export function ForkCoderTunnelChip({
  environmentId
}: {
  environmentId: string | undefined
}): React.JSX.Element | null {
  const text = useCoderTunnelText()
  const { config, state, supervising } = useCoderTunnel(environmentId ?? '')
  if (!environmentId || !config) {
    return null
  }
  const phase: CoderTunnelPhase = supervising && state ? state.phase : 'stopped'
  const signInPorts = supervising ? signInPortsText(text, state?.signInForward) : null
  const label = (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <span className={cn('size-1.5 shrink-0 rounded-full', coderTunnelDotClass(phase))} />
      {text('chip', { state: text(`phase.${phase}`) })}
      {signInPorts ? <span>{`\u00b7 ${text('signInChip', { ports: signInPorts })}`}</span> : null}
    </span>
  )
  if (!state?.lastError || isCoderTunnelUp(phase)) {
    return label
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{label}</TooltipTrigger>
      <TooltipContent className="max-w-80">
        {text('lastError', { error: state.lastError })}
      </TooltipContent>
    </Tooltip>
  )
}
