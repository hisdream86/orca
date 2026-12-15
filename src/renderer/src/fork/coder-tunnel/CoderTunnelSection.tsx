import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { CoderTunnelEnvironmentRow } from './CoderTunnelEnvironmentRow'
import { useCoderTunnelText } from './coder-tunnel-text'

/** Remote Orcastra Servers: "Open through Coder" for each saved server. Desktop only. */
export function ForkCoderTunnelSection({
  environments
}: {
  environments: readonly PublicKnownRuntimeEnvironment[]
}): React.JSX.Element | null {
  const text = useCoderTunnelText()
  const api = window.orcaFork?.coderTunnel
  if (!api || environments.length === 0) {
    return null
  }
  return (
    <div data-settings-section="coder-tunnel" className="scroll-mt-8 space-y-2">
      <div className="space-y-0.5 px-4">
        <p className="text-xs font-medium text-muted-foreground">{text('title')}</p>
        <p className="text-xs text-muted-foreground">{text('description')}</p>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {environments.map((environment) => (
          <CoderTunnelEnvironmentRow
            key={environment.id}
            api={api}
            environmentId={environment.id}
            name={environment.name}
          />
        ))}
      </div>
    </div>
  )
}
