// Upstream owns `orchestration.send`; this pins what the hand-off reads from it, so a release sync
// that changes the receipt or the refusal codes fails here instead of silently splitting threads.
import { afterEach, expect, it, vi } from 'vitest'
import { handOffSlackMessage } from '../../../shared/fork/slack-intake/slack-intake-handoff'
import { bot } from '../../bots/team-share/home-worker-start.test-support'
import {
  rig,
  settleTeammateRig,
  stubUserData
} from '../../bots/team-share/teammate-tabs.test-support'
import { createSlackIntakeBotPort } from './slack-intake-bot-port'

afterEach(settleTeammateRig)

const GONE = '99999999-9999-4999-8999-999999999999'

it('hands off to the bot in process: a new chat, then that same chat, else a new one', async () => {
  const r = await rig()
  stubUserData()
  vi.spyOn(r.runtime.bots, 'enabled').mockReturnValue(true)
  const port = createSlackIntakeBotPort(r.runtime)
  const name = bot(r).name

  const first = await port.send({ bot: name, chatId: null, subject: 'Slack mention', body: 'one' })
  expect(first.chatId).toMatch(/^[0-9a-f-]{36}$/)
  expect(
    await port.send({ bot: name, chatId: first.chatId, subject: 'reply', body: 'two' })
  ).toEqual(first)
  const stored = r.runtime
    .getOrchestrationDb()
    .db.prepare("SELECT to_handle, body FROM messages WHERE type = 'handoff' ORDER BY rowid")
    .all()
  expect(stored).toEqual([
    { to_handle: `orca_session_id:${first.chatId}`, body: 'one' },
    { to_handle: `orca_session_id:${first.chatId}`, body: 'two' }
  ])

  await expect(
    port.send({ bot: 'No Such Bot', chatId: null, subject: 's', body: 'b' })
  ).rejects.toMatchObject({ code: 'bot_not_found' })
  const fallback = await handOffSlackMessage({
    message: {
      kind: 'dm',
      channelId: 'D0DIRECT01',
      channelName: null,
      channelType: 'im',
      ts: '1800000000.000100',
      threadTs: '1800000000.000100',
      userId: 'U0ASKER001',
      userName: 'asker',
      isBot: false,
      viaApp: false,
      text: 'hi',
      permalink: null,
      sources: []
    },
    context: { thread: [] },
    bot: name,
    chatId: GONE,
    port
  })
  expect(fallback.chatId).toMatch(/^[0-9a-f-]{36}$/)
  expect(fallback.chatId).not.toBe(first.chatId)
  expect(fallback.detail).toContain(`its earlier chat ${GONE} is gone`)
})
