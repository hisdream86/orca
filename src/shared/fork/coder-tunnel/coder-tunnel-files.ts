import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  jsonRecord,
  normalizeCoderTunnelSettings,
  type CoderTunnelSettings
} from './coder-tunnel-settings'
import type { CoderTunnelState, CoderTunnelStatusFile } from './coder-tunnel-status'

export const CODER_TUNNEL_SETTINGS_FILE = 'fork-coder-tunnel-settings.json'
export const CODER_TUNNEL_STATUS_FILE = 'fork-coder-tunnel-status.json'

/** Node only. Beside, not inside, Orca's settings so upstream settings stay untouched. */
export function coderTunnelSettingsPath(userDataPath: string): string {
  return join(userDataPath, CODER_TUNNEL_SETTINGS_FILE)
}

export function coderTunnelStatusPath(userDataPath: string): string {
  return join(userDataPath, CODER_TUNNEL_STATUS_FILE)
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** Temp file then rename, so the app and the CLI never read a half-written file. */
async function writeFileAtomic(file: string, contents: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, contents)
  await rename(temp, file)
}

export async function readCoderTunnelSettings(userDataPath: string): Promise<CoderTunnelSettings> {
  return normalizeCoderTunnelSettings(await readJson(coderTunnelSettingsPath(userDataPath)))
}

export async function writeCoderTunnelSettings(
  userDataPath: string,
  settings: CoderTunnelSettings
): Promise<CoderTunnelSettings> {
  const next = normalizeCoderTunnelSettings(settings)
  await writeFileAtomic(coderTunnelSettingsPath(userDataPath), `${JSON.stringify(next, null, 2)}\n`)
  return next
}

function isCoderTunnelState(value: unknown): value is CoderTunnelState {
  const record = jsonRecord(value)
  return (
    typeof record.environmentId === 'string' &&
    typeof record.phase === 'string' &&
    typeof record.workspace === 'string' &&
    typeof record.localPort === 'number'
  )
}

export async function readCoderTunnelStatusFile(
  userDataPath: string
): Promise<CoderTunnelStatusFile | null> {
  const raw = jsonRecord(await readJson(coderTunnelStatusPath(userDataPath)))
  if (typeof raw.pid !== 'number') {
    return null
  }
  const tunnels: Record<string, CoderTunnelState> = {}
  for (const [id, value] of Object.entries(jsonRecord(raw.tunnels))) {
    if (isCoderTunnelState(value)) {
      tunnels[id] = value
    }
  }
  return {
    pid: raw.pid,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    tunnels
  }
}

export async function writeCoderTunnelStatusFile(
  userDataPath: string,
  status: CoderTunnelStatusFile
): Promise<void> {
  await writeFileAtomic(coderTunnelStatusPath(userDataPath), `${JSON.stringify(status, null, 2)}\n`)
}
