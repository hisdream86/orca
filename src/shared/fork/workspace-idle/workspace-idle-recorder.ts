import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalizeWorkspaceIdleStamps, type WorkspaceIdleHostSnapshot } from './workspace-idle-rpc'
import { isWorkspaceIdleRecord } from './workspace-idle-settings'

export const WORKSPACE_IDLE_STATE_FILE_NAME = 'fork-workspace-idle-state.json'

/** Node only; beside, not inside, the host's own records so upstream metadata stays untouched. */
export function workspaceIdleStatePath(userDataPath: string): string {
  return join(userDataPath, WORKSPACE_IDLE_STATE_FILE_NAME)
}

/** Enough for every live workspace; the oldest stamps go first. */
const MAX_ENTRIES = 5000

export type WorkspaceIdleKnownWorkspace = { id: string; createdAt?: number }

type Stamps = Map<string, number>

function raise(stamps: Stamps, id: string, at: number): boolean {
  const prior = stamps.get(id)
  if (prior !== undefined && prior >= at) {
    return false
  }
  stamps.set(id, at)
  return true
}

function newest(stamps: Stamps): Record<string, number> {
  const entries = [...stamps]
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1] - a[1])
    entries.length = MAX_ENTRIES
  }
  return Object.fromEntries(entries)
}

async function readState(file: string): Promise<{ inputAt: Stamps; seenAt: Stamps }> {
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    raw = null
  }
  const record = isWorkspaceIdleRecord(raw) ? raw : {}
  return {
    inputAt: new Map(Object.entries(normalizeWorkspaceIdleStamps(record.inputAt))),
    seenAt: new Map(Object.entries(normalizeWorkspaceIdleStamps(record.seenAt)))
  }
}

/**
 * The owner's last input per workspace on this host, persisted in its own file. Stamps only rise, and
 * a write merges with the file first, so two processes on one profile never move a stamp back.
 */
export class WorkspaceIdleRecorder {
  private readonly inputAt: Stamps = new Map()
  private readonly seenAt: Stamps = new Map()
  private loading: Promise<void> | null = null
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly options: { now?: () => number; flushDelayMs?: number } = {}
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  /** Cheap enough for every keystroke: a map write and, at most, one pending timer. */
  noteInput(worktreeId: string, at = this.now()): void {
    if (!worktreeId || !raise(this.inputAt, worktreeId, at)) {
      return
    }
    void this.ensureLoaded()
    this.scheduleFlush()
  }

  /** Stamps for every workspace the host knows; one with no creation time ages from now on. */
  async snapshot(
    known: readonly WorkspaceIdleKnownWorkspace[]
  ): Promise<WorkspaceIdleHostSnapshot> {
    await this.ensureLoaded()
    const now = this.now()
    const inputAt: Record<string, number> = {}
    const baselineAt: Record<string, number> = {}
    for (const { id, createdAt } of known) {
      const input = this.inputAt.get(id)
      if (input !== undefined) {
        inputAt[id] = input
      }
      if (typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0) {
        baselineAt[id] = createdAt
        continue
      }
      if (!this.seenAt.has(id) && input === undefined) {
        this.seenAt.set(id, now)
        this.scheduleFlush()
      }
      const seen = this.seenAt.get(id)
      if (seen !== undefined) {
        baselineAt[id] = seen
      }
    }
    return { inputAt, baselineAt }
  }

  /** Writes pending stamps now; quit and tests call it. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const run = async (): Promise<void> => {
      if (!this.dirty) {
        return
      }
      this.dirty = false
      await this.ensureLoaded()
      const onDisk = await readState(this.file)
      this.mergeFrom(onDisk)
      try {
        await mkdir(dirname(this.file), { recursive: true })
        const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`
        const body = { version: 1, inputAt: newest(this.inputAt), seenAt: newest(this.seenAt) }
        await writeFile(temp, `${JSON.stringify(body)}\n`)
        await rename(temp, this.file)
      } catch (error) {
        this.dirty = true
        throw error
      }
    }
    this.writing = this.writing.then(run, run)
    await this.writing
  }

  private ensureLoaded(): Promise<void> {
    this.loading ??= readState(this.file).then((state) => this.mergeFrom(state))
    return this.loading
  }

  private mergeFrom(state: { inputAt: Stamps; seenAt: Stamps }): void {
    for (const [id, at] of state.inputAt) {
      raise(this.inputAt, id, at)
    }
    for (const [id, at] of state.seenAt) {
      // The first sighting wins, so a workspace never looks newer than it did.
      const prior = this.seenAt.get(id)
      if (prior === undefined || at < prior) {
        this.seenAt.set(id, at)
      }
    }
  }

  private scheduleFlush(): void {
    this.dirty = true
    if (this.timer) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush().catch((error: unknown) =>
        console.warn('[fork workspace-idle] could not save input stamps:', error)
      )
    }, this.options.flushDelayMs ?? 2000)
    this.timer.unref?.()
  }
}
