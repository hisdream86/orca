import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  removeExpiredSlackIntakeArchives,
  runSlackIntakeArchiveSweep,
  slackIntakeArchiveVerdict,
  SLACK_INTAKE_ARCHIVE_IDLE_MS,
  SLACK_INTAKE_ARCHIVE_RETENTION_MS,
  type SlackIntakeChatArchivePort,
  type SlackIntakeChatFacts,
  type SlackIntakeChatTranscript
} from './slack-intake-archive'
import { slackIntakeHandoffMail } from './slack-intake-handoff'
import type { SlackIntakeMessage } from './slack-intake-message'
import { runSlackIntakeTick } from './slack-intake-poller'
import { normalizeSlackIntakeSettings } from './slack-intake-settings'
import { EMPTY_SLACK_INTAKE_STATE, type SlackIntakeState } from './slack-intake-state'

const NOW = Date.UTC(2026, 11, 20, 12)
const DAY = 24 * 3600 * 1000
const THREAD = 'C0CHANNEL1/1797000000.000100'
const DM = 'D0DIRECT01'

const idle: SlackIntakeChatFacts = {
  exists: true,
  botChat: true,
  home: false,
  running: false,
  needsYou: false,
  lastActivityAt: NOW - 4 * DAY
}

const transcript: SlackIntakeChatTranscript = {
  title: 'Slack mention in #eng',
  bot: 'Taskcatcher',
  entries: [
    {
      kind: 'message',
      at: NOW - 5 * DAY,
      author: 'Slack intake hand-off',
      text: 'kind: dm\nchannel: D0DIRECT01 (direct message)\nts: 1797000000.000200\npermalink: https://acme.slack.com/archives/D0DIRECT01/p1797000000000200'
    },
    { kind: 'message', at: NOW - 5 * DAY + 1000, author: 'Taskcatcher', text: 'Done: rebased.' },
    {
      kind: 'tool',
      at: NOW - 5 * DAY + 500,
      name: 'Bash',
      command: 'git rebase origin/main',
      result: 'ok',
      failed: false
    }
  ],
  workspaces: ['fix-login'],
  items: []
}

function stateWith(chats: SlackIntakeState['threadChats']): SlackIntakeState {
  return { ...EMPTY_SLACK_INTAKE_STATE, threadChats: chats }
}

function fakePort(facts: Record<string, SlackIntakeChatFacts>, root: string) {
  const calls: string[] = []
  const port: SlackIntakeChatArchivePort = {
    facts: async (chatId) => facts[chatId] ?? { ...idle, exists: false },
    transcript: async (chatId) => {
      calls.push(`transcript ${chatId}`)
      return transcript
    },
    delete: vi.fn(async (chatId: string) => {
      // The archive is on disk before Orca is asked to delete.
      const files = await readdir(join(root, '2026-12')).catch(() => [])
      calls.push(`delete ${chatId} with ${files.length} archive(s)`)
    })
  }
  return { port, calls }
}

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'slack-intake-archive-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('Slack intake chat archive', () => {
  it('archives only chats quiet 3 days that are not Home, running or waiting on the owner', () => {
    const verdict = (facts: Partial<SlackIntakeChatFacts>) =>
      slackIntakeArchiveVerdict({ ...idle, ...facts }, NOW)
    expect(verdict({})).toEqual({ action: 'archive' })
    expect(verdict({ exists: false })).toEqual({ action: 'gone' })
    expect(verdict({ home: true }).action).toBe('keep')
    expect(verdict({ botChat: false }).action).toBe('keep')
    expect(verdict({ running: true }).action).toBe('keep')
    expect(verdict({ needsYou: true }).action).toBe('keep')
    // Items that could not be read count as a reason to keep it.
    expect(verdict({ needsYou: null }).action).toBe('keep')
    expect(verdict({ lastActivityAt: NOW - DAY }).action).toBe('keep')
  })

  it('archives first, deletes after, and points the next chat for that thread at the archive', async () => {
    const recent = { chatId: 'chat-recent', at: NOW - SLACK_INTAKE_ARCHIVE_IDLE_MS + 1 }
    const { port, calls } = fakePort({ 'chat-old': idle, 'chat-recent': idle }, root)
    const state = await runSlackIntakeArchiveSweep({
      state: stateWith({
        [DM]: { chatId: 'chat-old', at: NOW - SLACK_INTAKE_ARCHIVE_IDLE_MS },
        [THREAD]: recent
      }),
      nowMs: NOW,
      teamUrl: 'https://acme.slack.com/',
      root,
      port
    })
    const path = join(root, '2026-12', 'D0DIRECT01-dm-1797000000.000200.md')
    expect(calls).toEqual(['transcript chat-old', 'delete chat-old with 1 archive(s)'])
    expect(state.threadChats).toEqual({ [THREAD]: recent })
    expect(state.archive).toMatchObject({
      archivedCount: 1,
      lastArchivedAt: NOW,
      lastSweepAt: NOW,
      byThread: { [DM]: { path, at: NOW } },
      recentPaths: [path],
      failures: {}
    })
    const markdown = await readFile(path, 'utf8')
    expect(markdown).toContain('https://acme.slack.com/archives/D0DIRECT01/p1797000000000200')
    expect(markdown).toContain('Workspaces: fix-login')
    expect(markdown).toContain('tool Bash: `git rebase origin/main`')

    const handOff = vi.fn(
      async (_message: SlackIntakeMessage, _chat: string | null, _archive: string | null) => ({
        bot: 'Taskcatcher',
        chatId: 'chat-new',
        detail: 'ok'
      })
    )
    const message: SlackIntakeMessage = {
      kind: 'dm',
      channelId: DM,
      channelName: null,
      channelType: 'im',
      ts: `${NOW / 1000 - 30}.000100`,
      threadTs: `${NOW / 1000 - 30}.000100`,
      userId: 'U0ASKER001',
      userName: 'asker',
      isBot: false,
      viaApp: false,
      text: 'one more thing',
      permalink: null,
      sources: []
    }
    await runSlackIntakeTick({
      settings: normalizeSlackIntakeSettings({ enabled: true, ownerUserId: 'U0OWNER01' }),
      state: { ...state, watermarkTs: `${NOW / 1000 - 60}.000000` },
      nowMs: NOW,
      detect: async () => ({ messages: [message], checked: {}, problems: [], unreadable: {} }),
      handOff
    })
    expect(handOff).toHaveBeenCalledWith(message, null, path)
    expect(slackIntakeHandoffMail(message, { thread: [] }, path).body).toContain(
      `Earlier conversation archived at ${path}; read it for prior decisions.`
    )
  })

  it('keeps the chat and no archive when the delete fails, and counts the failures', async () => {
    const { port } = fakePort({ 'chat-old': idle }, root)
    port.delete = async () => {
      throw new Error('Delete chat refused: workers')
    }
    const sweep = (state: SlackIntakeState) =>
      runSlackIntakeArchiveSweep({ state, nowMs: NOW, teamUrl: null, root, port })
    const first = await sweep(stateWith({ [THREAD]: { chatId: 'chat-old', at: NOW - 4 * DAY } }))
    const second = await sweep(first)
    expect(second.threadChats[THREAD]?.chatId).toBe('chat-old')
    expect(second.archive.archivedCount).toBe(0)
    expect(second.archive.failures[THREAD]).toMatchObject({
      attempts: 2,
      error: 'Delete chat refused: workers'
    })
    expect(await readdir(root, { recursive: true })).toEqual([])

    // A chat that started running while it was archived is not deleted, and its archive goes.
    const deletes = vi.fn(async () => undefined)
    let reads = 0
    const waking: SlackIntakeChatArchivePort = {
      ...port,
      facts: async () => (reads++ === 0 ? idle : { ...idle, running: true }),
      delete: deletes
    }
    const woke = await runSlackIntakeArchiveSweep({
      state: stateWith({ [THREAD]: { chatId: 'chat-old', at: NOW - 4 * DAY } }),
      nowMs: NOW,
      teamUrl: null,
      root,
      port: waking
    })
    expect(deletes).not.toHaveBeenCalled()
    expect(woke.threadChats[THREAD]).toBeDefined()
    expect(await readdir(root, { recursive: true })).toEqual([])
  })

  it('removes archive files older than 90 days and nothing else', async () => {
    const month = join(root, '2026-08')
    await mkdir(month, { recursive: true })
    const old = join(month, 'C0OLD-1.md')
    const kept = join(month, 'C0NEW-1.md')
    const other = join(month, 'notes.txt')
    for (const file of [old, kept, other]) {
      await writeFile(file, 'x')
    }
    const oldAt = (NOW - SLACK_INTAKE_ARCHIVE_RETENTION_MS) / 1000
    await utimes(old, oldAt, oldAt)
    await utimes(other, oldAt, oldAt)
    await utimes(kept, oldAt + 60, oldAt + 60)
    expect(await removeExpiredSlackIntakeArchives(root, NOW)).toBe(1)
    expect((await readdir(month)).sort()).toEqual(['C0NEW-1.md', 'notes.txt'])
    await rm(kept)
    await rm(other)
    await removeExpiredSlackIntakeArchives(root, NOW)
    await expect(stat(month)).rejects.toThrow()
  })
})
