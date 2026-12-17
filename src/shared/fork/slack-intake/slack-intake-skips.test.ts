import { describe, expect, it, vi } from 'vitest'
import { SlackIntakeDetector } from './slack-intake-detect'
import type { SlackIntakeMessage } from './slack-intake-message'
import { runSlackIntakeTick } from './slack-intake-poller'
import {
  EMPTY_SLACK_INTAKE_STATE,
  SLACK_INTAKE_RECENT_LIMIT,
  SLACK_INTAKE_RECENT_SKIPPED_LIMIT,
  withRecentOutcome,
  type SlackIntakeOutcome
} from './slack-intake-state'
import { slackIntakeOutcomeLine, slackIntakeRecentHeader } from './slack-intake-status'
import {
  fakeApi,
  handedTo,
  hit,
  INPUT,
  NOW,
  OWNER,
  raw,
  SETTINGS,
  stateAt,
  ts
} from './slack-intake.test-fixture'

describe('Slack intake app-posted messages and skips', () => {
  const MENTIONS = { ...INPUT, settings: { ...SETTINGS, kinds: ['mention' as const] } }
  const tick = (
    detector: SlackIntakeDetector,
    handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
  ) =>
    runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(600),
      nowMs: NOW,
      detect: (input) => detector.detect({ ...input, settings: MENTIONS.settings }),
      handOff
    })

  it('hands off a person posting through an app, and skips and lists real bot posts', async () => {
    const api = fakeApi({
      mentions: [
        hit(30, { viaApp: true, userId: 'U0PERSON01', text: `<@${OWNER}> please review` }),
        hit(20, { viaApp: true, userId: 'U0APPBOT01' }),
        hit(10, { isBot: true, userId: null })
      ],
      botUsers: ['U0APPBOT01']
    })
    const handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
    const detector = new SlackIntakeDetector(api)
    const { state } = await tick(detector, handOff)
    expect(handOff.mock.calls.map(([m]) => m.userId)).toEqual(['U0PERSON01'])
    expect(state.recent.map(({ ts: at, action, detail }) => [at, action, detail])).toEqual([
      [ts(10), 'skipped', 'bot message'],
      [ts(20), 'skipped', 'bot message'],
      [ts(30), 'handed-off', handedTo().detail]
    ])
    expect(api.calls.filter((call) => call.startsWith('users.info'))).toEqual([
      'users.info U0PERSON01',
      'users.info U0APPBOT01'
    ])
    await detector.detect(MENTIONS)
    expect(api.calls.filter((call) => call.startsWith('users.info'))).toHaveLength(2)
  })

  it('without users.info, hands off a mention but skips a DM with the reason; a rate limit ends the tick', async () => {
    class RateLimited extends Error {}
    const api = fakeApi({
      mentions: [hit(30, { viaApp: true, userId: 'U0PERSON01' })],
      dms: [{ id: 'D0DIRECT01', type: 'im' }],
      history: { D0DIRECT01: [raw(20, { viaApp: true, userId: 'U0APPBOT01' })] }
    })
    api.isBotUser = async () => {
      throw new Error('Slack users.info failed: missing_scope')
    }
    const handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
    const { state } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(600),
      nowMs: NOW,
      detect: (input) =>
        new SlackIntakeDetector(api).detect({
          ...input,
          settings: { ...SETTINGS, kinds: ['mention', 'dm'] }
        }),
      handOff
    })
    expect(handOff.mock.calls.map(([m]) => m.kind)).toEqual(['mention'])
    expect(state.recent[0]).toMatchObject({
      kind: 'dm',
      action: 'skipped',
      detail: 'bot message (author not checked: Slack users.info failed: missing_scope)'
    })
    expect(state.lastError).toContain('author check: Slack users.info failed: missing_scope')
    api.isBotUser = async () => {
      throw new RateLimited('Slack rate limit')
    }
    const detector = new SlackIntakeDetector(api, {
      isTransient: (error) => error instanceof RateLimited
    })
    await expect(detector.detect(MENTIONS)).rejects.toThrow('Slack rate limit')
  })

  it('shows skipped rows in status with their reason and author', () => {
    const base = {
      at: Date.UTC(2026, 0, 2, 3, 4, 5),
      kind: 'mention' as const,
      channelId: 'C0CHANNEL1',
      channelName: 'eng',
      ts: ts(30),
      threadTs: ts(30),
      author: 'asker',
      summary: 'please review',
      permalink: null
    }
    const recent: SlackIntakeOutcome[] = [
      { ...base, key: 'a', action: 'skipped', detail: 'bot message' },
      { ...base, key: 'b', action: 'handed-off', detail: 'handed to Helper chat chat-1' }
    ]
    const time = (ms: number): string => new Date(ms).toISOString().slice(0, 19)
    expect(slackIntakeRecentHeader(recent)).toBe('Recent messages (1 handed off, 1 skipped):')
    expect(recent.map((outcome) => slackIntakeOutcomeLine(outcome, time))).toEqual([
      '  2026-01-02T03:04:05  mention  #eng  skipped: bot message (from asker)',
      '  2026-01-02T03:04:05  mention  #eng  handed-off: handed to Helper chat chat-1'
    ])
  })
  it('keeps skipped rows to their own cap so they never push hand-offs out', () => {
    const outcome = (i: number, action: SlackIntakeOutcome['action']): SlackIntakeOutcome => ({
      key: `C0CHANNEL1/${i}.000000`,
      at: i,
      kind: 'mention',
      channelId: 'C0CHANNEL1',
      channelName: 'eng',
      ts: `${i}.000000`,
      threadTs: `${i}.000000`,
      author: 'asker',
      summary: '',
      permalink: null,
      action,
      detail: action
    })
    let state = EMPTY_SLACK_INTAKE_STATE
    for (let i = 0; i < 10; i += 1) {
      state = withRecentOutcome(state, outcome(i, 'handed-off'))
    }
    for (let i = 10; i < 100; i += 1) {
      state = withRecentOutcome(state, outcome(i, 'skipped'))
    }
    const skipped = state.recent.filter((entry) => entry.action === 'skipped')
    expect(skipped).toHaveLength(SLACK_INTAKE_RECENT_SKIPPED_LIMIT)
    expect(skipped[0].at).toBe(99)
    expect(state.recent.filter((entry) => entry.action === 'handed-off')).toHaveLength(10)
    for (let i = 100; i < 200; i += 1) {
      state = withRecentOutcome(state, outcome(i, 'handed-off'))
    }
    expect(state.recent).toHaveLength(SLACK_INTAKE_RECENT_LIMIT)
    expect(state.recent[0].at).toBe(199)
  })
})
