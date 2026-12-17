// Slack intake status with a hand-off, a failure and skipped rows (muted, with their author).
import { defineFixture } from '@/component-fixtures/component-fixture'
import { normalizeSlackIntakeSettings } from '../../../../shared/fork/slack-intake/slack-intake-settings'
import {
  EMPTY_SLACK_INTAKE_STATE,
  type SlackIntakeOutcome
} from '../../../../shared/fork/slack-intake/slack-intake-state'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { SlackIntakeStatusRow } from './SlackIntakeStatusRow'

const now = Date.now()

function outcome(
  key: string,
  action: SlackIntakeOutcome['action'],
  detail: string,
  extra: Partial<SlackIntakeOutcome> = {}
): SlackIntakeOutcome {
  return {
    key,
    at: now,
    kind: 'mention',
    channelId: 'C0CHANNEL1',
    channelName: 'eng',
    ts: '1800000000.000100',
    threadTs: '1800000000.000100',
    author: 'Avery',
    summary: 'can you review this change?',
    permalink: 'https://example.slack.com/archives/C0CHANNEL1/p1800000000000100',
    action,
    detail,
    ...extra
  }
}

const { byThread: _byThread, ...archive } = EMPTY_SLACK_INTAKE_STATE.archive

const status: SlackIntakeStatus = {
  settings: normalizeSlackIntakeSettings({ enabled: true, ownerUserId: 'U0OWNER01' }),
  token: { saved: true, sealing: 'os-keychain', sealingNote: null },
  poller: 'running',
  state: {
    ...EMPTY_SLACK_INTAKE_STATE,
    archive: { ...archive, folder: '~/archive' },
    lastPollAt: now,
    lastSuccessAt: now,
    recent: [
      outcome('a', 'handed-off', 'handed to Helper chat chat-1'),
      outcome('b', 'skipped', 'bot message', {
        kind: 'dm',
        channelName: null,
        channelId: 'D0DIRECT01',
        author: 'Build Notifier',
        summary: 'nightly build passed'
      }),
      outcome('c', 'skipped', 'does not mention the owner', { author: 'Jordan' }),
      outcome('d', 'failed', 'bot Helper not found')
    ]
  }
}

export const recent = defineFixture({
  width: 640,
  render: () => (
    <SlackIntakeStatusRow status={status} busy={false} error={null} onPollNow={() => {}} />
  )
})
