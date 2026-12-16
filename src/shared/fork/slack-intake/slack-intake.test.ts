import { describe, expect, it, vi } from 'vitest'
import { SlackIntakeDetector, type SlackIntakeDetectInput } from './slack-intake-detect'
import type {
  SlackIntakeDetection,
  SlackIntakeMessage,
  SlackRawMessage,
  SlackReadApi,
  SlackSearchHit
} from './slack-intake-message'
import {
  handOffSlackMessage,
  slackIntakeHandoffMail,
  type SlackIntakeBotPort
} from './slack-intake-handoff'
import {
  runSlackIntakeTick,
  SLACK_INTAKE_MAX_ATTEMPTS,
  type SlackHandOffResult
} from './slack-intake-poller'
import {
  applySlackIntakeSettingsPatch,
  normalizeSlackIntakeSettings,
  type SlackIntakeSettings
} from './slack-intake-settings'
import {
  EMPTY_SLACK_INTAKE_STATE,
  SLACK_INTAKE_UNREADABLE_TTL_MS,
  type SlackIntakeState
} from './slack-intake-state'

const OWNER = 'U0OWNER01'
const NOW = 1_800_000_000_000
const NOW_S = NOW / 1000
const TEAM = 'https://acme.slack.com/'
const SETTINGS: SlackIntakeSettings = normalizeSlackIntakeSettings({
  enabled: true,
  ownerUserId: OWNER,
  teamUrl: TEAM,
  excludeUserIds: ['U0NOTIFY01']
})

const ts = (secondsAgo: number): string => `${NOW_S - secondsAgo}.000100`

function message(
  secondsAgo: number,
  overrides: Partial<SlackIntakeMessage> = {}
): SlackIntakeMessage {
  const own = ts(secondsAgo)
  return {
    kind: 'mention',
    channelId: 'C0CHANNEL1',
    channelName: 'eng',
    channelType: 'channel',
    ts: own,
    threadTs: own,
    userId: 'U0ASKER001',
    userName: 'asker',
    isBot: false,
    text: `<@${OWNER}> can you look at this?`,
    permalink: null,
    sources: [],
    ...overrides
  }
}

function detected(
  messages: SlackIntakeMessage[],
  extra: Partial<SlackIntakeDetection> = {}
): () => Promise<SlackIntakeDetection> {
  return async () => ({ messages, checked: {}, problems: [], unreadable: {}, ...extra })
}

function handedTo(chatId: string | null = 'chat-1'): SlackHandOffResult {
  return { bot: 'Taskcatcher', chatId, detail: `handed to Taskcatcher chat ${chatId}` }
}

function stateAt(secondsAgo: number, extra: Partial<SlackIntakeState> = {}): SlackIntakeState {
  const watermark = `${NOW_S - secondsAgo}.000000`
  return { ...EMPTY_SLACK_INTAKE_STATE, watermarkTs: watermark, startedTs: watermark, ...extra }
}

describe('Slack intake poller', () => {
  it('starts from now on first run, reading and handing off nothing', async () => {
    const detect = vi.fn()
    const handOff = vi.fn()
    const { state, handedOff } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: EMPTY_SLACK_INTAKE_STATE,
      nowMs: NOW,
      detect,
      handOff
    })
    expect(handedOff).toBe(0)
    expect(detect).not.toHaveBeenCalled()
    expect(state.watermarkTs).toBe(`${NOW_S}.000000`)
    expect(state.startedTs).toBe(`${NOW_S}.000000`)
  })

  it('hands off oldest first, at most five, never twice, and nothing from before it started', async () => {
    const messages = [50, 10, 40, 30, 20, 45, 5].map((ago) =>
      message(ago, { threadTs: `${NOW_S - 1000 - ago}.000000` })
    )
    const handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
    const first = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(60),
      nowMs: NOW,
      detect: detected([message(120), ...messages]),
      handOff
    })
    expect(handOff.mock.calls.map(([m]) => m.ts)).toEqual([50, 45, 40, 30, 20].map(ts))
    expect(first.state.recent[0]).toMatchObject({
      kind: 'mention',
      action: 'handed-off',
      detail: 'handed to Taskcatcher chat chat-1',
      chatId: 'chat-1'
    })
    handOff.mockClear()
    await runSlackIntakeTick({
      settings: SETTINGS,
      state: first.state,
      nowMs: NOW + 60_000,
      detect: detected(messages),
      handOff
    })
    expect(handOff.mock.calls.map(([m]) => m.ts)).toEqual([10, 5].map(ts))
  })

  it('stops at a failed hand-off so nothing passes it, retries it, then gives up', async () => {
    const failing = message(30)
    const later = message(20, { threadTs: ts(25) })
    const handOff = vi.fn(async (m: SlackIntakeMessage) => {
      if (m.ts === failing.ts) {
        throw new Error('bot_not_found: No bot named Taskcatcher')
      }
      return handedTo()
    })
    let state = stateAt(60)
    for (let attempt = 1; attempt < SLACK_INTAKE_MAX_ATTEMPTS; attempt += 1) {
      const result = await runSlackIntakeTick({
        settings: SETTINGS,
        state,
        nowMs: NOW,
        detect: detected([later, failing]),
        handOff
      })
      state = result.state
      expect(result.failure).toContain('bot_not_found')
      expect(state.recent[0]).toMatchObject({ key: `C0CHANNEL1/${failing.ts}`, action: 'failed' })
      expect(state.handled[`C0CHANNEL1/${later.ts}`]).toBeUndefined()
      expect(state.watermarkTs).toBe(`${NOW_S - 60}.000000`)
    }
    const last = await runSlackIntakeTick({
      settings: SETTINGS,
      state,
      nowMs: NOW,
      detect: detected([later, failing]),
      handOff
    })
    expect(last.state.recent.find((o) => o.ts === failing.ts)).toMatchObject({
      action: 'skipped',
      detail: expect.stringContaining(`gave up after ${SLACK_INTAKE_MAX_ATTEMPTS}`)
    })
    // The give-up ends that tick; the next one moves on to the message behind it.
    const next = await runSlackIntakeTick({
      settings: SETTINGS,
      state: last.state,
      nowMs: NOW,
      detect: detected([later, failing]),
      handOff
    })
    expect(next.state.handled[`C0CHANNEL1/${later.ts}`]).toBe(NOW)
  })

  it('passes over own, bot and excluded messages without a hand-off', async () => {
    const handOff = vi.fn(async () => handedTo())
    const { state } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(60),
      nowMs: NOW,
      detect: detected([
        message(40, { userId: OWNER, kind: 'dm', text: 'hi' }),
        message(30, { isBot: true }),
        message(20, { userId: 'U0NOTIFY01' }),
        message(10, { text: 'no mention here' })
      ]),
      handOff
    })
    expect(handOff).not.toHaveBeenCalled()
    expect(Object.keys(state.handled)).toHaveLength(4)
    expect(state.recent).toEqual([])
  })

  it('groups by Slack thread, and a DM or group DM by conversation, threads in it included', async () => {
    const root = ts(100)
    const chats = ['chat-a', 'chat-b', 'chat-dm', 'chat-group']
    const handOff = vi.fn(async (_m: SlackIntakeMessage, chatId: string | null) =>
      handedTo(chatId ?? chats.shift() ?? null)
    )
    const dm = { channelId: 'D0DIRECT01', channelName: null, channelType: 'im' as const }
    const group = { channelId: 'G0GROUPDM1', channelName: null, channelType: 'mpim' as const }
    const messages = detected([
      message(50, { threadTs: root }),
      message(45, { threadTs: root, kind: 'thread-reply', text: 'more' }),
      message(40),
      message(30, { ...dm, kind: 'dm', text: 'ping' }),
      message(25, { ...dm, kind: 'dm', text: 'ping again' }),
      // A reply in a thread inside the DM stays in the DM's chat.
      message(20, { ...dm, kind: 'thread-reply', threadTs: ts(30), text: 'in a DM thread' }),
      message(15, { ...group, kind: 'dm', text: 'hi all' }),
      message(10, { ...group, kind: 'dm', text: 'anyone?' })
    ])
    // Five hand-offs per tick: the second tick takes the rest.
    const tick = (state: SlackIntakeState) =>
      runSlackIntakeTick({ settings: SETTINGS, state, nowMs: NOW, detect: messages, handOff })
    const { state } = await tick((await tick(stateAt(200))).state)
    expect(handOff.mock.calls.map(([, chatId]) => chatId)).toEqual([
      null,
      'chat-a',
      null,
      null,
      'chat-dm',
      'chat-dm',
      null,
      'chat-group'
    ])
    expect(state.threadChats).toMatchObject({
      [`C0CHANNEL1/${root}`]: { chatId: 'chat-a' },
      D0DIRECT01: { chatId: 'chat-dm', at: NOW },
      G0GROUPDM1: { chatId: 'chat-group' }
    })
  })

  it('keeps a DM conversation in its chat while active, and starts a new one after 3 quiet days', async () => {
    const dm = { channelId: 'D0DIRECT01', channelName: null, channelType: 'im' as const }
    const handOff = vi.fn(async (_m: SlackIntakeMessage, chatId: string | null) =>
      handedTo(chatId ?? 'chat-new')
    )
    const chatsLastUsed = (daysAgo: number) =>
      stateAt(60, {
        threadChats: {
          D0DIRECT01: { chatId: 'chat-dm', at: NOW - daysAgo * 24 * 3600_000 },
          [`C0CHANNEL1/${ts(5000)}`]: { chatId: 'chat-thread', at: NOW - daysAgo * 24 * 3600_000 }
        }
      })
    const tick = (state: SlackIntakeState) =>
      runSlackIntakeTick({
        settings: SETTINGS,
        state,
        nowMs: NOW,
        detect: detected([
          message(30, { ...dm, kind: 'dm' }),
          message(20, { threadTs: ts(5000), kind: 'thread-reply' })
        ]),
        handOff
      })
    await tick(chatsLastUsed(2))
    await tick(chatsLastUsed(4))
    expect(handOff.mock.calls.map(([, chatId]) => chatId)).toEqual([
      'chat-dm',
      'chat-thread',
      null,
      'chat-thread'
    ])
  })

  it('moves a source on only when nothing read from it still waits for a hand-off', async () => {
    const source = 'dm:D0DIRECT01'
    const waiting = message(20, { kind: 'dm', channelId: 'D0DIRECT01', sources: [source] })
    const result = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(60),
      nowMs: NOW,
      detect: detected([waiting], { checked: { [source]: `${NOW_S}.000000` } }),
      handOff: async () => {
        throw new Error('send failed')
      }
    })
    expect(result.state.sources[source]).toBeUndefined()
    const done = await runSlackIntakeTick({
      settings: SETTINGS,
      state: result.state,
      nowMs: NOW,
      detect: detected([waiting], { checked: { [source]: `${NOW_S}.000000` } }),
      handOff: async () => handedTo()
    })
    expect(done.state.sources[source]).toBe(`${NOW_S}.000000`)
  })
})

function hit(secondsAgo: number, overrides: Partial<SlackSearchHit> = {}): SlackSearchHit {
  const own = ts(secondsAgo)
  return {
    channelId: 'C0CHANNEL1',
    channelName: 'eng',
    channelType: 'channel',
    ts: own,
    threadTs: own,
    userId: 'U0ASKER001',
    userName: 'asker',
    isBot: false,
    text: `<@${OWNER}> look`,
    permalink: `https://acme.slack.com/archives/C0CHANNEL1/p${own.replace('.', '')}`,
    ...overrides
  }
}

function raw(secondsAgo: number, overrides: Partial<SlackRawMessage> = {}): SlackRawMessage {
  return {
    ts: ts(secondsAgo),
    threadTs: null,
    userId: 'U0ASKER001',
    userName: 'asker',
    isBot: false,
    text: 'hello',
    ...overrides
  }
}

function fakeApi(parts: {
  mentions?: SlackSearchHit[]
  own?: SlackSearchHit[]
  replies?: Record<string, SlackRawMessage[]>
  dms?: { id: string; type: 'im' | 'mpim' }[]
  history?: Record<string, SlackRawMessage[]>
}): SlackReadApi & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    search: async (query) => {
      calls.push(`search ${query}`)
      return query.startsWith('from:') ? (parts.own ?? []) : (parts.mentions ?? [])
    },
    replies: async (channelId, threadTs, oldestTs) => {
      calls.push(`replies ${channelId}/${threadTs} from ${oldestTs}`)
      return parts.replies?.[`${channelId}/${threadTs}`] ?? []
    },
    directConversations: async () => {
      calls.push('dms')
      return parts.dms ?? []
    },
    history: async (channelId, oldestTs) => {
      calls.push(`history ${channelId} from ${oldestTs}`)
      return parts.history?.[channelId] ?? []
    }
  }
}

const INPUT: SlackIntakeDetectInput = {
  settings: SETTINGS,
  nowMs: NOW,
  mentionOldestSeconds: NOW_S - 600,
  floorTs: `${NOW_S - 3600}.000000`,
  sources: {},
  unreadable: {}
}

describe('Slack intake detection', () => {
  it('finds mentions by searching for the owner', async () => {
    const api = fakeApi({ mentions: [hit(30)] })
    const detection = await new SlackIntakeDetector(api).detect({
      ...INPUT,
      settings: { ...SETTINGS, kinds: ['mention'] }
    })
    expect(api.calls).toEqual([`search <@${OWNER}>`])
    expect(detection.messages).toEqual([
      expect.objectContaining({ kind: 'mention', ts: ts(30), channelName: 'eng' })
    ])
  })

  it('finds new replies after the owner spoke in a thread, skipping the root and older replies', async () => {
    const root = ts(900)
    const api = fakeApi({
      own: [hit(300, { userId: OWNER, threadTs: root, text: 'my answer' })],
      replies: {
        [`C0CHANNEL1/${root}`]: [
          raw(900, { ts: root, threadTs: root }),
          raw(400, { threadTs: root, text: 'before me' }),
          raw(300, { threadTs: root, userId: OWNER }),
          raw(100, { threadTs: root, text: 'thanks, one more thing' })
        ]
      }
    })
    const detection = await new SlackIntakeDetector(api).detect({
      ...INPUT,
      settings: { ...SETTINGS, kinds: ['thread-reply'] }
    })
    expect(api.calls).toEqual([
      `search from:<@${OWNER}>`,
      `replies C0CHANNEL1/${root} from ${ts(300)}`
    ])
    // The owner's own reply comes back too; the tick passes over it.
    expect(detection.messages.map((m) => [m.kind, m.ts, m.threadTs])).toEqual([
      ['thread-reply', ts(300), root],
      ['thread-reply', ts(100), root]
    ])
    expect(detection.messages[1].permalink).toBe(
      `https://acme.slack.com/archives/C0CHANNEL1/p${ts(100).replace('.', '')}?thread_ts=${root}&cid=C0CHANNEL1`
    )
    expect(detection.checked).toEqual({ [`thread:C0CHANNEL1/${root}`]: `${NOW_S}.000000` })
  })

  it('reads DMs and group DMs from where each was read through, else from the floor', async () => {
    const api = fakeApi({
      dms: [
        { id: 'D0DIRECT01', type: 'im' },
        { id: 'G0GROUPDM1', type: 'mpim' }
      ],
      history: { D0DIRECT01: [raw(20)], G0GROUPDM1: [raw(10, { text: 'all of us' })] }
    })
    const detection = await new SlackIntakeDetector(api).detect({
      ...INPUT,
      settings: { ...SETTINGS, kinds: ['dm'] },
      sources: { 'dm:D0DIRECT01': `${NOW_S - 120}.000000` }
    })
    expect(api.calls).toEqual([
      `search from:<@${OWNER}>`,
      'dms',
      `history D0DIRECT01 from ${NOW_S - 180}.000000`,
      `history G0GROUPDM1 from ${INPUT.floorTs}`
    ])
    expect(detection.messages.map((m) => [m.kind, m.channelId, m.channelType])).toEqual([
      ['dm', 'D0DIRECT01', 'im'],
      ['dm', 'G0GROUPDM1', 'mpim']
    ])
  })

  it('hands off a message found as both a mention and a reply in the owner thread once', async () => {
    const root = ts(900)
    const both = ts(100)
    const api = fakeApi({
      mentions: [hit(100, { threadTs: root })],
      own: [hit(300, { userId: OWNER, threadTs: root })],
      replies: { [`C0CHANNEL1/${root}`]: [raw(100, { threadTs: root, text: `<@${OWNER}> look` })] }
    })
    const detector = new SlackIntakeDetector(api)
    const handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
    const { state } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(600),
      nowMs: NOW,
      detect: (input) => detector.detect(input),
      handOff
    })
    expect(handOff).toHaveBeenCalledTimes(1)
    expect(handOff.mock.calls[0][0]).toMatchObject({
      kind: 'mention',
      ts: both,
      sources: [`thread:C0CHANNEL1/${root}`]
    })
    expect(state.recent.map((o) => [o.kind, o.ts])).toEqual([['mention', both]])
  })

  it('reads a bounded number of threads and DMs per tick, in rotation', async () => {
    const own = Array.from({ length: 25 }, (_, i) =>
      hit(1000 + i, { userId: OWNER, threadTs: ts(5000 + i) })
    )
    const dms = Array.from({ length: 20 }, (_, i) => ({
      id: `D0DM${String(i).padStart(6, '0')}`,
      type: 'im' as const
    }))
    const api = fakeApi({ own, dms })
    const detector = new SlackIntakeDetector(api)
    const reads = async (): Promise<string[]> => {
      api.calls.length = 0
      await detector.detect(INPUT)
      return api.calls.filter((call) => call.startsWith('replies') || call.startsWith('history'))
    }
    const first = await reads()
    const second = await reads()
    expect(first).toHaveLength(20)
    expect(second).toHaveLength(20)
    expect(new Set([...first, ...second]).size).toBe(40)
  })

  it('records a failing source as a problem but lets a rate limit end the tick', async () => {
    class RateLimited extends Error {}
    const api = fakeApi({ dms: [{ id: 'D0DIRECT01', type: 'im' }] })
    api.history = async () => {
      throw new Error('Slack conversations.history failed: missing_scope')
    }
    const detection = await new SlackIntakeDetector(api).detect(INPUT)
    expect(detection.problems).toEqual([
      'direct messages: Slack conversations.history failed: missing_scope'
    ])
    api.history = async () => {
      throw new RateLimited('Slack rate limit')
    }
    await expect(
      new SlackIntakeDetector(api, { isTransient: (error) => error instanceof RateLimited }).detect(
        INPUT
      )
    ).rejects.toThrow('Slack rate limit')
  })
})

describe('Slack intake unreadable channels', () => {
  class SlackError extends Error {
    constructor(readonly code: string) {
      super(`Slack conversations.replies failed: ${code}`)
    }
  }
  const unreadableOptions = {
    isUnreadable: (error: unknown) =>
      error instanceof SlackError && ['channel_not_found', 'not_in_channel'].includes(error.code)
  }
  const hidden = ts(900)
  const hiddenToo = ts(800)
  const open = ts(700)
  const setup = (failure: string) => {
    const api = fakeApi({
      own: [
        hit(300, { userId: OWNER, channelId: 'C0HIDDEN01', threadTs: hidden }),
        hit(310, { userId: OWNER, channelId: 'C0HIDDEN01', threadTs: hiddenToo }),
        hit(320, { userId: OWNER, threadTs: open })
      ],
      replies: { [`C0CHANNEL1/${open}`]: [raw(100, { threadTs: open })] }
    })
    const replies = api.replies
    api.replies = async (channelId, threadTs, oldestTs) => {
      if (channelId === 'C0HIDDEN01') {
        api.calls.push(`replies ${channelId}/${threadTs}`)
        throw new SlackError(failure)
      }
      return replies(channelId, threadTs, oldestTs)
    }
    const detector = new SlackIntakeDetector(api, unreadableOptions)
    const tick = (state: SlackIntakeState, nowMs: number) =>
      runSlackIntakeTick({
        settings: { ...SETTINGS, kinds: ['thread-reply'] },
        state,
        nowMs,
        detect: (input) => detector.detect(input),
        handOff: async () => handedTo()
      })
    const replyCalls = () => api.calls.filter((call) => call.startsWith('replies'))
    return { api, tick, replyCalls }
  }

  it('sets aside a channel the token cannot open, without an error, and skips it from then on', async () => {
    const { api, tick, replyCalls } = setup('channel_not_found')
    const first = await tick(stateAt(600), NOW)
    expect(first.state.lastError).toBeNull()
    expect(first.state.unreadable).toEqual({ C0HIDDEN01: NOW })
    // One failed read covers the channel's other threads; readable threads are still read.
    expect(replyCalls()).toEqual([
      `replies C0HIDDEN01/${hidden}`,
      `replies C0CHANNEL1/${open} from ${ts(320)}`
    ])
    expect(first.handedOff).toBe(1)

    api.calls.length = 0
    const second = await tick(first.state, NOW + 60_000)
    expect(replyCalls()).toEqual([`replies C0CHANNEL1/${open} from ${NOW_S - 60}.000000`])
    expect(second.state.unreadable).toEqual({ C0HIDDEN01: NOW })
    expect(second.state.lastError).toBeNull()
  })

  it('tries an unreadable channel again once its entry expires', async () => {
    const { api, tick, replyCalls } = setup('channel_not_found')
    const fresh = await tick(
      stateAt(600, { unreadable: { C0HIDDEN01: NOW - SLACK_INTAKE_UNREADABLE_TTL_MS + 1 } }),
      NOW
    )
    expect(replyCalls()).toEqual([`replies C0CHANNEL1/${open} from ${ts(320)}`])
    expect(fresh.state.unreadable).toEqual({
      C0HIDDEN01: NOW - SLACK_INTAKE_UNREADABLE_TTL_MS + 1
    })

    api.calls.length = 0
    const expired = await tick(
      stateAt(600, { unreadable: { C0HIDDEN01: NOW - SLACK_INTAKE_UNREADABLE_TTL_MS } }),
      NOW
    )
    expect(replyCalls()[0]).toBe(`replies C0HIDDEN01/${hidden}`)
    expect(expired.state.unreadable).toEqual({ C0HIDDEN01: NOW })
  })

  it('still reports errors that are not about the channel', async () => {
    const { tick } = setup('missing_scope')
    const { state } = await tick(stateAt(600), NOW)
    expect(state.unreadable).toEqual({})
    expect(state.lastError).toBe(
      'thread replies: Slack conversations.replies failed: missing_scope; ' +
        'thread replies: Slack conversations.replies failed: missing_scope'
    )
  })
})

describe('Slack intake hand-off', () => {
  const thread = [
    { ts: ts(900), userId: 'U0ROOT0001', userName: 'root', text: 'Deploy is failing' },
    { ts: ts(100), userId: 'U0ASKER001', userName: 'asker', text: `<@${OWNER}> any idea?` }
  ]
  const reply = message(100, {
    kind: 'thread-reply',
    threadTs: ts(900),
    text: `<@${OWNER}> any idea?`,
    permalink: 'https://acme.slack.com/archives/C0CHANNEL1/p1?thread_ts=2&cid=C0CHANNEL1'
  })

  function port(chats: Record<string, 'ok' | 'gone' | 'error'> = {}) {
    const send = vi.fn<SlackIntakeBotPort['send']>(async ({ chatId }) => {
      if (chatId && chats[chatId] === 'gone') {
        throw Object.assign(new Error('Taskcatcher has no chat'), { code: 'bot_chat_not_found' })
      }
      if (chatId && chats[chatId] === 'error') {
        throw Object.assign(new Error('Bots are paused'), { code: 'bots_disabled' })
      }
      return { chatId: chatId ?? 'chat-new' }
    })
    return { send }
  }

  it('carries the facts and the whole thread, and leaves the judgment to the bot', () => {
    const { subject, body } = slackIntakeHandoffMail(reply, { thread })
    expect(subject).toBe('Slack reply in your thread in #eng: any idea?')
    for (const line of [
      'kind: thread-reply',
      'channel: C0CHANNEL1 (#eng)',
      `ts: ${reply.ts}`,
      `thread_ts: ${ts(900)}`,
      `permalink: ${reply.permalink}`,
      'author: asker (U0ASKER001)',
      `Message:\n@${OWNER} any idea?`,
      `Full thread (root first):\n[root] Deploy is failing\n\n[asker] @${OWNER} any idea?`
    ]) {
      expect(body).toContain(line)
    }
  })

  it('gives a DM hand-off the recent conversation instead of a one-message thread', () => {
    const dm = message(10, {
      kind: 'dm',
      channelId: 'D0DIRECT01',
      channelName: null,
      channelType: 'im',
      text: 'and the staging one too?'
    })
    const recent = [
      { ts: ts(300), userId: OWNER, userName: 'me', text: 'which deploy?' },
      { ts: ts(200), userId: 'U0ASKER001', userName: 'asker', text: 'the prod one failed' },
      { ts: dm.ts, userId: 'U0ASKER001', userName: 'asker', text: dm.text }
    ]
    const { subject, body } = slackIntakeHandoffMail(dm, { thread: [], recent })
    expect(subject).toBe('Slack DM in direct message: and the staging one too?')
    expect(body).toContain(
      'Recent direct message conversation (oldest first, up to 20 messages):\n[me] which deploy?\n\n[asker] the prod one failed\n\n[asker] and the staging one too?'
    )
    expect(body).not.toContain('Full thread')
    expect(body).toContain('a new chat after 3 quiet days')
  })

  it('starts a new chat for a new thread and reuses the thread chat after', async () => {
    const fresh = port()
    expect(
      await handOffSlackMessage({
        message: reply,
        context: { thread },
        bot: 'Taskcatcher',
        chatId: null,
        port: fresh
      })
    ).toEqual({
      bot: 'Taskcatcher',
      chatId: 'chat-new',
      detail: 'handed to Taskcatcher chat chat-new'
    })
    const reused = port({ 'chat-1': 'ok' })
    await handOffSlackMessage({
      message: reply,
      context: { thread },
      bot: 'Taskcatcher',
      chatId: 'chat-1',
      port: reused
    })
    expect(reused.send.mock.calls.map(([input]) => input.chatId)).toEqual(['chat-1'])
  })

  it('opens a new chat when the thread chat is gone, but fails on any other refusal', async () => {
    const gone = port({ 'chat-1': 'gone' })
    const result = await handOffSlackMessage({
      message: reply,
      context: { thread },
      bot: 'Taskcatcher',
      chatId: 'chat-1',
      port: gone
    })
    expect(gone.send.mock.calls.map(([input]) => input.chatId)).toEqual(['chat-1', null])
    expect(result.chatId).toBe('chat-new')
    await expect(
      handOffSlackMessage({
        message: reply,
        context: { thread },
        bot: 'Taskcatcher',
        chatId: 'chat-1',
        port: port({ 'chat-1': 'error' })
      })
    ).rejects.toThrow('Bots are paused')
  })
})

describe('Slack intake settings', () => {
  it('defaults to Taskcatcher, all kinds and no excluded users, and never lets a patch set the owner', () => {
    const settings = normalizeSlackIntakeSettings({ channelProjects: { eng: 'api' } })
    expect(settings.handoffBot).toBe('Taskcatcher')
    expect(settings.kinds).toEqual(['mention', 'thread-reply', 'dm'])
    expect(settings.excludeUserIds).toEqual([])
    expect(settings).not.toHaveProperty('channelProjects')
    const patched = applySlackIntakeSettingsPatch(SETTINGS, {
      ownerUserId: 'U0ATTACKER',
      handoffBot: ' bot:Inbox ',
      kinds: ['dm', 'bogus', 'mention']
    })
    expect(patched.ownerUserId).toBe(OWNER)
    expect(patched.handoffBot).toBe('Inbox')
    expect(patched.kinds).toEqual(['mention', 'dm'])
    expect(applySlackIntakeSettingsPatch(SETTINGS, { handoffBot: 'a\nb' }).handoffBot).toBe(
      'Taskcatcher'
    )
  })
})
