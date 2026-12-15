/** "Open through Coder" for one saved remote environment: `coder port-forward <workspace> --tcp <local>:<remote>`. */
export type CoderTunnelConfig = {
  workspace: string
  remotePort: number
  localPort: number
}

/** Keyed by saved environment id; stored in `fork-coder-tunnel-settings.json`, beside Orca's settings. */
export type CoderTunnelSettings = {
  environments: Record<string, CoderTunnelConfig>
}

export const CODER_TUNNEL_DEFAULT_REMOTE_PORT = 6768

// Coder workspace names: letters, digits and dashes; `owner/name` addresses another owner's workspace.
const WORKSPACE = /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\/)?[A-Za-z0-9][A-Za-z0-9-]{0,62}$/

export function isCoderWorkspaceName(value: string): boolean {
  return WORKSPACE.test(value)
}

export function isTcpPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535
}

/** Throws a person-readable message; used by the Settings bridge and the CLI before saving. */
export function validateCoderTunnelConfig(input: {
  workspace?: unknown
  remotePort?: unknown
  localPort?: unknown
}): CoderTunnelConfig {
  const workspace = typeof input.workspace === 'string' ? input.workspace.trim() : ''
  if (!isCoderWorkspaceName(workspace)) {
    throw new Error('Pass a Coder workspace name, such as my-workspace or owner/my-workspace.')
  }
  const remotePort = input.remotePort ?? CODER_TUNNEL_DEFAULT_REMOTE_PORT
  if (!isTcpPort(remotePort)) {
    throw new Error('The remote port must be a whole number from 1 to 65535.')
  }
  if (!isTcpPort(input.localPort)) {
    throw new Error('The local port must be a whole number from 1 to 65535.')
  }
  return { workspace, remotePort, localPort: input.localPort }
}

export function jsonRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
}

export function normalizeCoderTunnelSettings(raw: unknown): CoderTunnelSettings {
  const environments: Record<string, CoderTunnelConfig> = {}
  for (const [id, value] of Object.entries(jsonRecord(jsonRecord(raw).environments))) {
    if (!id) {
      continue
    }
    try {
      environments[id] = validateCoderTunnelConfig(jsonRecord(value))
    } catch {
      // A hand-edited entry that no longer validates is dropped, not half-used.
    }
  }
  return { environments }
}

/** Two environments forwarding to one local port would fight over it. */
export function coderTunnelPortOwner(
  settings: CoderTunnelSettings,
  localPort: number,
  exceptEnvironmentId: string
): string | null {
  for (const [id, config] of Object.entries(settings.environments)) {
    if (id !== exceptEnvironmentId && config.localPort === localPort) {
      return id
    }
  }
  return null
}

export function sameCoderTunnelConfig(a: CoderTunnelConfig, b: CoderTunnelConfig): boolean {
  return a.workspace === b.workspace && a.remotePort === b.remotePort && a.localPort === b.localPort
}
