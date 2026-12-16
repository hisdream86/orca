import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  isWorkspaceIdleRecord,
  normalizeWorkspaceIdleSettings,
  validWorkspaceIdleSettings,
  WORKSPACE_IDLE_SETTINGS_FILE_NAME,
  type WorkspaceIdleSettings
} from './workspace-idle-settings'

/** Node only; in the profile's userData beside the other fork files. */
export function workspaceIdleSettingsPath(userDataPath: string): string {
  return join(userDataPath, WORKSPACE_IDLE_SETTINGS_FILE_NAME)
}

async function readSaved(file: string): Promise<Record<string, unknown>> {
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'))
    return isWorkspaceIdleRecord(saved) ? saved : {}
  } catch {
    return {}
  }
}

export async function readWorkspaceIdleSettings(
  userDataPath: string
): Promise<WorkspaceIdleSettings> {
  return normalizeWorkspaceIdleSettings(await readSaved(workspaceIdleSettingsPath(userDataPath)))
}

/** Merges a partial update over the saved file (temp file, then rename), so future keys survive. */
export async function updateWorkspaceIdleSettings(
  userDataPath: string,
  patch: unknown
): Promise<WorkspaceIdleSettings> {
  const file = workspaceIdleSettingsPath(userDataPath)
  const base = await readSaved(file)
  const next = normalizeWorkspaceIdleSettings({ ...base, ...validWorkspaceIdleSettings(patch) })
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify({ ...base, ...next }, null, 2)}\n`)
  await rename(temp, file)
  return next
}
