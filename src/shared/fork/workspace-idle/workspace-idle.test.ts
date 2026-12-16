import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { workspaceIdleBucket, workspaceIdleSince } from './workspace-idle-bucket'
import { WorkspaceIdleRecorder, workspaceIdleStatePath } from './workspace-idle-recorder'
import {
  DEFAULT_WORKSPACE_IDLE_SETTINGS,
  normalizeWorkspaceIdleSettings
} from './workspace-idle-settings'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 16, 12)
const DEFAULTS = DEFAULT_WORKSPACE_IDLE_SETTINGS

describe('bucket', () => {
  it('turns yellow at 1 day, orange at 3 and red at 7, each boundary inclusive', () => {
    const at = (ageMs: number) => workspaceIdleBucket(NOW - ageMs, NOW, DEFAULTS)
    expect([at(0), at(DAY - 1), at(DAY), at(3 * DAY - 1), at(3 * DAY)]).toEqual([0, 0, 1, 1, 2])
    expect([at(7 * DAY - 1), at(7 * DAY), at(400 * DAY)]).toEqual([2, 3, 3])
    // A host clock ahead of this one reads as just now.
    expect(at(-5 * DAY)).toBe(0)
    expect(workspaceIdleBucket(NOW - 2 * DAY, NOW, { thresholdsDays: [0.5, 1, 2] })).toBe(3)
  })

  it('ages from input, else the host baseline, else the client creation time', () => {
    expect(workspaceIdleSince(NOW - DAY, NOW - 9 * DAY, NOW - 9 * DAY)).toEqual({
      at: NOW - DAY,
      input: true
    })
    expect(workspaceIdleSince(undefined, NOW - 9 * DAY, NOW)).toEqual({
      at: NOW - 9 * DAY,
      input: false
    })
    expect(workspaceIdleSince(undefined, undefined, NOW - DAY)).toEqual({
      at: NOW - DAY,
      input: false
    })
    expect(workspaceIdleSince(undefined, undefined, undefined)).toBeNull()
  })

  it('keeps settings whose thresholds are positive and increasing, else the defaults', () => {
    expect(normalizeWorkspaceIdleSettings({ enabled: false, thresholdsDays: [2, 4, 8] })).toEqual({
      enabled: false,
      thresholdsDays: [2, 4, 8]
    })
    for (const bad of [[3, 1, 7], [0, 3, 7], [1, 1, 7], [1, 3], ['1', 3, 7], null]) {
      expect(normalizeWorkspaceIdleSettings({ thresholdsDays: bad }).thresholdsDays).toEqual([
        1, 3, 7
      ])
    }
  })
})

describe('recorder', () => {
  let dir: string | null = null
  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true })
      dir = null
    }
  })

  async function file(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'fork-workspace-idle-'))
    return workspaceIdleStatePath(dir)
  }

  it('survives a restart: stamps only rise and a new process reads them back', async () => {
    const path = await file()
    let now = NOW
    const first = new WorkspaceIdleRecorder(path, { now: () => now })
    first.noteInput('repo::/a', NOW - DAY)
    first.noteInput('repo::/a', NOW - 2 * DAY)
    first.noteInput('folder:f1')
    await first.flush()

    now = NOW + DAY
    const restarted = new WorkspaceIdleRecorder(path, { now: () => now })
    expect(
      await restarted.snapshot([
        { id: 'repo::/a', createdAt: NOW - 30 * DAY },
        { id: 'folder:f1', createdAt: NOW - 30 * DAY }
      ])
    ).toEqual({
      inputAt: { 'repo::/a': NOW - DAY, 'folder:f1': NOW },
      baselineAt: { 'repo::/a': NOW - 30 * DAY, 'folder:f1': NOW - 30 * DAY }
    })
  })

  it('merges with another writer on the same profile instead of overwriting it', async () => {
    const path = await file()
    const app = new WorkspaceIdleRecorder(path)
    const serve = new WorkspaceIdleRecorder(path)
    app.noteInput('repo::/a', NOW - DAY)
    serve.noteInput('repo::/b', NOW - 2 * DAY)
    serve.noteInput('repo::/a', NOW - 3 * DAY)
    await app.flush()
    await serve.flush()
    const saved = JSON.parse(await readFile(path, 'utf8'))
    expect(saved.inputAt).toEqual({ 'repo::/a': NOW - DAY, 'repo::/b': NOW - 2 * DAY })
  })

  it('ages a workspace with no creation time from when it was first seen, once', async () => {
    const path = await file()
    let now = NOW
    const recorder = new WorkspaceIdleRecorder(path, { now: () => now })
    expect((await recorder.snapshot([{ id: 'discovered' }])).baselineAt).toEqual({
      discovered: NOW
    })
    await recorder.flush()
    now = NOW + 5 * DAY
    const later = new WorkspaceIdleRecorder(path, { now: () => now })
    expect((await later.snapshot([{ id: 'discovered' }])).baselineAt).toEqual({ discovered: NOW })
  })

  it('reads a damaged file as empty and replaces it on the next write', async () => {
    const path = await file()
    await writeFile(path, '{not json')
    const recorder = new WorkspaceIdleRecorder(path)
    recorder.noteInput('repo::/a', NOW)
    await recorder.flush()
    expect(JSON.parse(await readFile(path, 'utf8')).inputAt).toEqual({ 'repo::/a': NOW })
  })
})
