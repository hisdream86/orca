import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SlackIntakeDetector } from './slack-intake-detect'
import { readSlackIntakeSettings, writeSlackIntakeSettings } from './slack-intake-files'
import type { SlackBotIdentity, SlackIntakeMessage } from './slack-intake-message'
import { runSlackIntakeTick } from './slack-intake-poller'
import {
  applySlackIntakeSettingsPatch,
  DEFAULT_SLACK_INTAKE_SETTINGS
} from './slack-intake-settings'
import {
  fakeApi,
  handedTo,
  hit,
  NOW,
  OWNER,
  raw,
  SETTINGS,
  stateAt,
  ts
} from './slack-intake.test-fixture'

const RELAY = 'B0000000001'
const OTHER = 'B0000000002'

/** A bot message posted under a person's name, as conversations.replies returns it. */
function botPost(secondsAgo: number, bot: SlackBotIdentity, threadTs: string, text: string) {
  return raw(secondsAgo, { threadTs, userId: null, userName: bot.postsAs, isBot: true, bot, text })
}

describe('Slack intake relay bots', () => {
  it('hands off a listed relay bot post as the person, and names an unlisted bot in its skip', async () => {
    const root = ts(900)
    const mention = ts(50)
    const translator = (postsAs: string): SlackBotIdentity => ({
      id: RELAY,
      name: 'Translator',
      postsAs
    })
    const api = fakeApi({
      // Search gives a bot's message an empty user and no bot id; it is re-read to learn the bot.
      mentions: [hit(50, { userId: null, userName: 'Person Three', text: `<@${OWNER}> look` })],
      own: [hit(300, { userId: OWNER, threadTs: root })],
      replies: {
        [`C0CHANNEL1/${root}`]: [
          raw(300, { threadTs: root, userId: OWNER }),
          botPost(100, translator('Person One'), root, 'translated reply'),
          botPost(90, { id: OTHER, name: 'Notifier', postsAs: 'Person Two' }, root, 'unlisted')
        ],
        [`C0CHANNEL1/${mention}`]: [
          botPost(50, translator('Person Three'), mention, `<@${OWNER}> look`)
        ]
      }
    })
    const settings = { ...SETTINGS, relayBotIds: [RELAY] }
    const detector = new SlackIntakeDetector(api)
    const handOff = vi.fn(async (_m: SlackIntakeMessage) => handedTo())
    const { state } = await runSlackIntakeTick({
      settings,
      state: stateAt(600),
      nowMs: NOW,
      detect: (input) => detector.detect({ ...input, settings }),
      handOff
    })
    expect(
      handOff.mock.calls.map(([m]) => [m.kind, m.ts, m.userId, m.userName, m.relayedBy])
    ).toEqual([
      ['thread-reply', ts(100), null, 'Person One', 'Translator'],
      ['mention', mention, null, 'Person Three', 'Translator']
    ])
    expect(state.recent.map((o) => [o.ts, o.action, o.detail, o.author])).toEqual([
      [mention, 'handed-off', `${handedTo().detail} (via Translator)`, 'Person Three'],
      [ts(90), 'skipped', `bot message (${OTHER}, posts as Person Two)`, 'Person Two'],
      [ts(100), 'handed-off', `${handedTo().detail} (via Translator)`, 'Person One']
    ])
  })

  it('adds, removes and keeps relay bot ids', async () => {
    let settings = applySlackIntakeSettingsPatch(DEFAULT_SLACK_INTAKE_SETTINGS, {
      addRelayBotIds: [' b0000000001 ', OTHER, 'not-a-bot', OTHER]
    })
    expect(settings.relayBotIds).toEqual([RELAY, OTHER])
    settings = applySlackIntakeSettingsPatch(settings, {
      removeRelayBotIds: [RELAY],
      addRelayBotIds: ['B0000000003']
    })
    expect(settings.relayBotIds).toEqual([OTHER, 'B0000000003'])
    const dir = await mkdtemp(join(tmpdir(), 'slack-intake-relay-'))
    try {
      await writeSlackIntakeSettings(dir, settings)
      expect((await readSlackIntakeSettings(dir)).relayBotIds).toEqual([OTHER, 'B0000000003'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    expect(applySlackIntakeSettingsPatch(settings, { relayBotIds: [] }).relayBotIds).toEqual([])
  })
})
