/** What the status probe seam needs; kept free of heavy imports since every probe loads it. */
export type CoderTunnelProbeGate = {
  ensureForProbe(
    environmentId: string,
    signal: AbortSignal
  ): Promise<{ code: string; message: string } | null>
}

let active: CoderTunnelProbeGate | null = null

export function setActiveCoderTunnelGate(gate: CoderTunnelProbeGate | null): void {
  active = gate
}

/**
 * Called before each status probe of a saved environment. Null means "go ahead": no tunnel is set
 * for it, the tunnel is up, or this process does not supervise tunnels (headless serve).
 */
export async function ensureForkCoderTunnel(
  environmentId: string,
  signal: AbortSignal
): Promise<{ code: string; message: string } | null> {
  return active ? active.ensureForProbe(environmentId, signal) : null
}
