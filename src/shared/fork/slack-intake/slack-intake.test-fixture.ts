import type { SlackIntakeDetectInput } from './slack-intake-detect'
import type {
  SlackIntakeDetection,
  SlackIntakeMessage,
  SlackRawMessage,
  SlackReadApi,
  SlackSearchHit
} from './slack-intake-message'
import type { SlackHandOffResult } from './slack-intake-poller'
import { normalizeSlackIntakeSettings, type SlackIntakeSettings } from './slack-intake-settings'
import { EMPTY_SLACK_INTAKE_STATE, type SlackIntakeState } from './slack-intake-state'

/** Shared fixtures for the Slack intake tests. */

export const OWNER = 'U0OWNER01'
export const NOW = 1_800_000_000_000
export const NOW_S = NOW / 1000
const TEAM = 'https://acme.slack.com/'
export const SETTINGS: SlackIntakeSettings = normalizeSlackIntakeSettings({
  enabled: true,
  ownerUserId: OWNER,
  teamUrl: TEAM,
  excludeUserIds: ['U0NOTIFY01']
})

export const ts = (secondsAgo: number): string => `${NOW_S - secondsAgo}.000100`

export function message(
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
    viaApp: false,
    text: `<@${OWNER}> can you look at this?`,
    permalink: null,
    sources: [],
    ...overrides
  }
}

export function detected(
  messages: SlackIntakeMessage[],
  extra: Partial<SlackIntakeDetection> = {}
): () => Promise<SlackIntakeDetection> {
  return async () => ({ messages, checked: {}, problems: [], unreadable: {}, ...extra })
}

export function handedTo(chatId: string | null = 'chat-1'): SlackHandOffResult {
  return { bot: 'Taskcatcher', chatId, detail: `handed to Taskcatcher chat ${chatId}` }
}

export function stateAt(
  secondsAgo: number,
  extra: Partial<SlackIntakeState> = {}
): SlackIntakeState {
  const watermark = `${NOW_S - secondsAgo}.000000`
  return { ...EMPTY_SLACK_INTAKE_STATE, watermarkTs: watermark, startedTs: watermark, ...extra }
}

export function hit(secondsAgo: number, overrides: Partial<SlackSearchHit> = {}): SlackSearchHit {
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
    viaApp: false,
    text: `<@${OWNER}> look`,
    permalink: `https://acme.slack.com/archives/C0CHANNEL1/p${own.replace('.', '')}`,
    ...overrides
  }
}

export function raw(secondsAgo: number, overrides: Partial<SlackRawMessage> = {}): SlackRawMessage {
  return {
    ts: ts(secondsAgo),
    threadTs: null,
    userId: 'U0ASKER001',
    userName: 'asker',
    isBot: false,
    viaApp: false,
    text: 'hello',
    ...overrides
  }
}

export function fakeApi(parts: {
  mentions?: SlackSearchHit[]
  own?: SlackSearchHit[]
  replies?: Record<string, SlackRawMessage[]>
  dms?: { id: string; type: 'im' | 'mpim' }[]
  history?: Record<string, SlackRawMessage[]>
  botUsers?: string[]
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
    },
    isBotUser: async (userId) => {
      calls.push(`users.info ${userId}`)
      return parts.botUsers?.includes(userId) ?? false
    }
  }
}

export const INPUT: SlackIntakeDetectInput = {
  settings: SETTINGS,
  nowMs: NOW,
  mentionOldestSeconds: NOW_S - 600,
  floorTs: `${NOW_S - 3600}.000000`,
  sources: {},
  unreadable: {}
}
