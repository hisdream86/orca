// Upstream owns the chat host, bot chats, items and Delete chat; this pins what the archive sweep
// reads from them, so a release sync that changes them fails here instead of deleting chats.
import { afterEach, expect, it, vi } from 'vitest'
import { bot } from '../../bots/team-share/home-worker-start.test-support'
import {
  rig,
  settleTeammateRig,
  stubUserData
} from '../../bots/team-share/teammate-tabs.test-support'
import { createSlackIntakeBotPort } from './slack-intake-bot-port'
import { createSlackIntakeChatArchivePort } from './slack-intake-chat-archive-port'

afterEach(settleTeammateRig)

const AT = 1_800_000_000_000

it('reads an intake chat whole through the chat host, keeps it while it needs you, then deletes it', async () => {
  const r = await rig()
  stubUserData()
  vi.spyOn(r.runtime.bots, 'enabled').mockReturnValue(true)
  const owner = bot(r)
  const sent = await createSlackIntakeBotPort(r.runtime).send({
    bot: owner.name,
    chatId: null,
    subject: 'Slack mention in #eng',
    body: 'Orcastra Slack intake found a new Slack message for you.\n\npermalink: https://acme.slack.com/archives/C1/p1'
  })
  const chatId = sent.chatId ?? ''
  const port = createSlackIntakeChatArchivePort(r.runtime)

  expect(await port.facts(chatId)).toMatchObject({
    exists: true,
    botChat: true,
    home: false,
    running: false,
    needsYou: false
  })
  // The mail reaches the chat's journal after the send answers.
  const transcript = await vi.waitFor(async () => {
    const read = await port.transcript(chatId)
    expect(read.entries).toHaveLength(1)
    return read
  })
  expect(transcript.bot).toBe(owner.name)
  expect(transcript.entries).toEqual([
    expect.objectContaining({
      kind: 'message',
      author: 'Slack intake hand-off',
      text: expect.stringContaining('permalink: https://acme.slack.com/archives/C1/p1')
    })
  ])

  const actor = { kind: 'bot' as const, botId: owner.id, chatId }
  const items = r.runtime.botItems.store()
  const { uid } = await items.add(
    {
      ownerBotId: owner.id,
      chatId,
      source: { kind: 'chat', title: null },
      title: 'Merge it?',
      status: 'working',
      links: []
    },
    actor,
    AT
  )
  await items.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Merge it?', options: [] }] } },
    actor,
    AT
  )
  expect((await port.facts(chatId)).needsYou).toBe(true)

  await port.delete(chatId)
  expect((await port.facts(chatId)).exists).toBe(false)
})
