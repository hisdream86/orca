import { readdir, rm, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from './slack-intake-files'
import {
  formatSlackIntakeArchive,
  slackIntakeArchiveFileName
} from './slack-intake-archive-markdown'
import {
  SLACK_INTAKE_ARCHIVE_RECENT_LIMIT,
  SLACK_INTAKE_ARCHIVE_THREAD_LIMIT,
  type SlackIntakeArchiveFailure,
  type SlackIntakeState,
  type SlackIntakeThreadChat
} from './slack-intake-state'

/**
 * Node only. Chats intake made pile up in the bot's sidebar, so a sweep archives each one quiet for
 * 3 days to Markdown on this host and then deletes it with Orca's own Delete chat. A later message
 * for the same thread starts a new chat that is pointed at the archive.
 */

export const SLACK_INTAKE_ARCHIVE_IDLE_MS = 3 * 24 * 3600 * 1000
export const SLACK_INTAKE_ARCHIVE_RETENTION_MS = 90 * 24 * 3600 * 1000
export const SLACK_INTAKE_ARCHIVE_SWEEP_MS = 3600 * 1000
export const SLACK_INTAKE_ARCHIVES_PER_SWEEP = 10
const MONTH_DIR = /^\d{4}-\d{2}$/

export function slackIntakeArchiveRoot(home: string): string {
  return join(home, '.taskcatcher', 'archive')
}

/** What the host knows about a chat; `needsYou` null when its items could not be read. */
export type SlackIntakeChatFacts = {
  exists: boolean
  /** One of a bot's own chats on this host. */
  botChat: boolean
  home: boolean
  /** A turn is running, or the chat waits on an approval or question. */
  running: boolean
  needsYou: boolean | null
  lastActivityAt: number | null
}

export type SlackIntakeTranscriptEntry =
  | { kind: 'message'; at: number | null; author: string; text: string }
  | {
      kind: 'tool'
      at: number | null
      name: string
      command: string
      result: string | null
      failed: boolean
    }
  | { kind: 'note'; at: number | null; text: string }

export type SlackIntakeChatTranscript = {
  title: string | null
  bot: string | null
  entries: SlackIntakeTranscriptEntry[]
  /** Workspaces the bot's workers for this chat ran in, when known. */
  workspaces: string[]
  /** The chat's bot items, one line each. */
  items: string[]
}

/** The runtime side: reads through Orca's own chat host and deletes with its Delete chat. */
export type SlackIntakeChatArchivePort = {
  facts: (chatId: string) => Promise<SlackIntakeChatFacts>
  transcript: (chatId: string) => Promise<SlackIntakeChatTranscript>
  /** Rejects when the delete was refused or failed. */
  delete: (chatId: string) => Promise<void>
}

export type SlackIntakeArchiveVerdict =
  | { action: 'archive' }
  | { action: 'gone' }
  | { action: 'keep'; reason: string }

/** Whether a chat whose last hand-off is old enough may be archived and deleted now. */
export function slackIntakeArchiveVerdict(
  facts: SlackIntakeChatFacts,
  nowMs: number
): SlackIntakeArchiveVerdict {
  if (!facts.exists) {
    return { action: 'gone' }
  }
  if (facts.home) {
    return { action: 'keep', reason: 'Home chat' }
  }
  if (!facts.botChat) {
    return { action: 'keep', reason: 'not a bot chat' }
  }
  if (facts.running) {
    return { action: 'keep', reason: 'running' }
  }
  if (facts.needsYou !== false) {
    return { action: 'keep', reason: facts.needsYou ? 'needs you' : 'items unreadable' }
  }
  // The owner may have talked in it since the last hand-off.
  if (
    facts.lastActivityAt !== null &&
    nowMs - facts.lastActivityAt < SLACK_INTAKE_ARCHIVE_IDLE_MS
  ) {
    return { action: 'keep', reason: 'recent activity' }
  }
  return { action: 'archive' }
}

export function slackIntakeArchivePointer(path: string): string {
  return `Earlier conversation archived at ${path}; read it for prior decisions.`
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** Writes under `<root>/<YYYY-MM>/` without replacing an earlier archive; returns the verified path. */
export async function writeSlackIntakeArchive(
  root: string,
  nowMs: number,
  fileName: string,
  markdown: string
): Promise<string> {
  const dir = join(root, new Date(nowMs).toISOString().slice(0, 7))
  const stem = fileName.replace(/\.md$/, '')
  let path = join(dir, fileName)
  for (let n = 2; await exists(path); n++) {
    path = join(dir, `${stem}-${n}.md`)
  }
  await writeFileAtomic(path, markdown, 0o600)
  const written = await stat(path)
  if (!written.isFile() || written.size === 0) {
    throw new Error(`archive ${path} is empty after writing`)
  }
  return path
}

/** Removes `<root>/<YYYY-MM>/*.md` older than the retention, then empty month folders. */
export async function removeExpiredSlackIntakeArchives(
  root: string,
  nowMs: number
): Promise<number> {
  let removed = 0
  const months = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const month of months) {
    if (!month.isDirectory() || !MONTH_DIR.test(month.name)) {
      continue
    }
    const dir = join(root, month.name)
    for (const file of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!file.isFile() || !file.name.endsWith('.md')) {
        continue
      }
      const path = join(dir, file.name)
      const info = await stat(path).catch(() => null)
      if (info && nowMs - info.mtimeMs >= SLACK_INTAKE_ARCHIVE_RETENTION_MS) {
        await rm(path, { force: true })
        removed += 1
      }
    }
    await rmdir(dir).catch(() => undefined)
  }
  return removed
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

/** The chats whose last hand-off is old enough, oldest first. */
export function slackIntakeArchiveCandidates(
  state: Pick<SlackIntakeState, 'threadChats'>,
  nowMs: number
): [string, SlackIntakeThreadChat][] {
  return Object.entries(state.threadChats)
    .filter(([, chat]) => nowMs - chat.at >= SLACK_INTAKE_ARCHIVE_IDLE_MS)
    .sort(([, left], [, right]) => left.at - right.at)
    .slice(0, SLACK_INTAKE_ARCHIVES_PER_SWEEP)
}

export function isSlackIntakeArchiveSweepDue(
  state: Pick<SlackIntakeState, 'archive'>,
  nowMs: number
): boolean {
  const last = state.archive.lastSweepAt
  return last === null || nowMs - last >= SLACK_INTAKE_ARCHIVE_SWEEP_MS
}

export type SlackIntakeArchiveSweepDeps = {
  state: SlackIntakeState
  nowMs: number
  teamUrl: string | null
  root: string
  port: SlackIntakeChatArchivePort
  /** Persist after each archived chat, so a crash never forgets an archive it made. */
  save?: (state: SlackIntakeState) => Promise<void>
}

/** One sweep. Archives first; deletes only after the archive is written and verified. */
export async function runSlackIntakeArchiveSweep(
  deps: SlackIntakeArchiveSweepDeps
): Promise<SlackIntakeState> {
  const { nowMs, port } = deps
  let state = deps.state
  const failures: Record<string, SlackIntakeArchiveFailure> = { ...state.archive.failures }
  const forget = (key: string): void => {
    const { [key]: _gone, ...threadChats } = state.threadChats
    state = { ...state, threadChats }
    delete failures[key]
  }
  for (const [key, chat] of slackIntakeArchiveCandidates(state, nowMs)) {
    let written: string | null = null
    try {
      const verdict = slackIntakeArchiveVerdict(await port.facts(chat.chatId), nowMs)
      if (verdict.action === 'gone') {
        forget(key)
        continue
      }
      if (verdict.action === 'keep') {
        delete failures[key]
        continue
      }
      const transcript = await port.transcript(chat.chatId)
      if (transcript.entries.length === 0) {
        throw new Error('the chat read back empty')
      }
      const markdown = formatSlackIntakeArchive({
        threadKey: key,
        chatId: chat.chatId,
        teamUrl: deps.teamUrl,
        transcript,
        nowMs
      })
      written = await writeSlackIntakeArchive(
        deps.root,
        nowMs,
        slackIntakeArchiveFileName(key, transcript, chat),
        markdown
      )
      // It may have woken while the archive was written.
      const again = slackIntakeArchiveVerdict(await port.facts(chat.chatId), nowMs)
      if (again.action !== 'archive') {
        await rm(written, { force: true })
        written = null
        if (again.action === 'gone') {
          forget(key)
        }
        continue
      }
      await port.delete(chat.chatId)
      const path = written
      written = null
      forget(key)
      state = {
        ...state,
        archive: {
          ...state.archive,
          archivedCount: state.archive.archivedCount + 1,
          lastArchivedAt: nowMs,
          byThread: { ...state.archive.byThread, [key]: { path, at: nowMs } },
          recentPaths: [path, ...state.archive.recentPaths].slice(
            0,
            SLACK_INTAKE_ARCHIVE_RECENT_LIMIT
          ),
          failures: { ...failures }
        }
      }
      await deps.save?.(state)
    } catch (error) {
      // The chat stays; an archive of it that was not followed by its delete would be a duplicate.
      if (written) {
        await rm(written, { force: true }).catch(() => undefined)
      }
      failures[key] = {
        attempts: (failures[key]?.attempts ?? 0) + 1,
        error: errorText(error),
        at: nowMs
      }
    }
  }
  const removed = await removeExpiredSlackIntakeArchives(deps.root, nowMs).catch(() => 0)
  const keep = nowMs - SLACK_INTAKE_ARCHIVE_RETENTION_MS
  return {
    ...state,
    archive: {
      ...state.archive,
      lastSweepAt: nowMs,
      removedFiles: state.archive.removedFiles + removed,
      // A pointer outlives its file by at most a sweep.
      byThread: Object.fromEntries(
        Object.entries(state.archive.byThread)
          .filter(([, entry]) => entry.at > keep)
          .sort(([, left], [, right]) => right.at - left.at)
          .slice(0, SLACK_INTAKE_ARCHIVE_THREAD_LIMIT)
      ),
      failures: Object.fromEntries(
        Object.entries(failures).filter(([key]) => state.threadChats[key] !== undefined)
      )
    }
  }
}
