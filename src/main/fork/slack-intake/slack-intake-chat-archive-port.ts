import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { BOT_ITEM_STATUSES, formatBotItemNumber } from '../../../shared/bots/bot-items'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createCanonicalOrcaSessionResolver } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { jsonRecord } from '../../../shared/fork/slack-intake/slack-intake-json'
import { deleteOrcaChat } from '../../native-chat/chat-deletion/orca-chat-delete'
import { botOfSession } from '../../bots/bot-session-tabs'
import { readBotChats } from '../../runtime/rpc/methods/bots-chats'
import type {
  SlackIntakeChatArchivePort,
  SlackIntakeChatFacts,
  SlackIntakeTranscriptEntry
} from '../../../shared/fork/slack-intake/slack-intake-archive'

/** Reads a chat through Orca's own chat host and deletes it with the sidebar's Delete chat. */

const HISTORY_PAGE = 200
const MAX_HISTORY_PAGES = 100
const HAND_OFF_MARK = 'Orcastra Slack intake found a new Slack message'

type ChatHost = NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>

async function chatHost(runtime: OrcaRuntimeService): Promise<ChatHost> {
  await runtime.ensureStructuredAgentSessionHost()
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('the chat host is not available')
  }
  return host
}

/** Every session of the chat's /clear lineage, the chat's own first. */
function lineageOf(host: ChatHost, chatId: string): string[] {
  const resolve = createCanonicalOrcaSessionResolver(readAgentSessionRecordStore())
  const rootOf = (id: string) => (isOrcaSessionId(id) ? resolve(id) : id)
  const root = rootOf(chatId)
  const ids = host.deps.store
    .listRecords()
    .map((record) => record.sessionId)
    .filter((id) => rootOf(id) === root)
  return [chatId, ...ids.filter((id) => id !== chatId)]
}

function commandOf(input: unknown): string {
  const fields = jsonRecord(input)
  for (const key of [
    'command',
    'cmd',
    'file_path',
    'path',
    'pattern',
    'url',
    'query',
    'description'
  ]) {
    const value = fields[key]
    if (typeof value === 'string' && value) {
      return value
    }
  }
  return typeof input === 'string' ? input : (JSON.stringify(input) ?? '')
}

function entriesOf(item: AgentJournalRenderItem, botName: string): SlackIntakeTranscriptEntry[] {
  const { body, observedAt: at } = item
  if (body.kind === 'turn') {
    return []
  }
  if (body.kind === 'message') {
    if (body.role === 'reasoning') {
      return []
    }
    const entries: SlackIntakeTranscriptEntry[] = []
    const text: string[] = []
    for (const block of body.blocks) {
      if (block.type === 'text') {
        text.push(block.text)
      } else if (block.type === 'tool-call') {
        entries.push({
          kind: 'tool',
          at,
          name: block.name,
          command: commandOf(block.input),
          result: null,
          failed: block.state === 'failed'
        })
      } else if (block.type === 'tool-result') {
        entries.push({ kind: 'note', at, text: `tool result: ${block.output}` })
      }
    }
    const joined = text.join('\n\n')
    if (joined.trim()) {
      const author =
        body.role === 'assistant'
          ? botName
          : body.role === 'user'
            ? joined.includes(HAND_OFF_MARK)
              ? 'Slack intake hand-off'
              : body.from
                ? 'Agent mail'
                : 'Owner'
            : body.role === 'system'
              ? 'System'
              : 'Tool'
      entries.unshift({ kind: 'message', at, author, text: joined })
    }
    return entries
  }
  if (body.kind === 'tool-call') {
    return [
      {
        kind: 'tool',
        at,
        name: body.name,
        command: commandOf(body.input),
        result: body.output?.head ?? null,
        failed: body.state === 'failed'
      }
    ]
  }
  if (body.kind === 'diff') {
    return [{ kind: 'note', at, text: `edited ${body.path}` }]
  }
  const text = 'text' in body && typeof body.text === 'string' ? body.text : null
  return [{ kind: 'note', at, text: text ? `${body.kind}: ${text}` : `[${body.kind}]` }]
}

/** The whole journal of one session, oldest first, each shortened message read whole. Throws when
 *  it cannot be read to its start, so an incomplete archive never leads to a delete. */
async function journalOf(host: ChatHost, sessionId: string): Promise<AgentJournalRenderItem[]> {
  const items = new Map<string, AgentJournalRenderItem>()
  let result = await host.history(
    { sessionId, direction: 'tail', limit: HISTORY_PAGE },
    'own-agent'
  )
  for (let page = 0; ; page++) {
    for (const item of result.page.items) {
      items.set(item.itemId, item)
    }
    if (!result.page.hasOlder) {
      break
    }
    if (page + 1 >= MAX_HISTORY_PAGES || result.page.items.length === 0) {
      throw new Error(`the chat's history could not be read to its start (${items.size} items)`)
    }
    result = await host.history(
      {
        sessionId,
        direction: 'before',
        cursor: result.page.window.nextCursor,
        limit: HISTORY_PAGE
      },
      'own-agent'
    )
    // A reset answers a cursor read with a tail page, which would splice newer items in.
    if (!result.ok) {
      throw new Error(`the chat's history reset while it was read (${result.reset})`)
    }
  }
  const ordered = [...items.values()].sort(
    (left, right) =>
      left.sequence - right.sequence || (left.sequenceIndex ?? 0) - (right.sequenceIndex ?? 0)
  )
  return Promise.all(
    ordered.map(async (item) =>
      item.shortened && item.body.kind === 'message'
        ? ((await host.historyItem(sessionId, item.itemId).catch(() => null)) ?? item)
        : item
    )
  )
}

export function createSlackIntakeChatArchivePort(
  runtime: OrcaRuntimeService
): SlackIntakeChatArchivePort {
  const facts = async (chatId: string): Promise<SlackIntakeChatFacts> => {
    const host = await chatHost(runtime)
    if (!host.deps.store.getRecord(chatId)) {
      return {
        exists: false,
        botChat: false,
        home: false,
        running: false,
        needsYou: null,
        lastActivityAt: null
      }
    }
    const lineage = lineageOf(host, chatId)
    const running = lineage.some((id) => {
      const status = host.readStatusSummary(id)?.status
      return status === 'working' || status === 'attention'
    })
    const bot = botOfSession(runtime.bots, chatId, host)
    if (!bot) {
      return {
        exists: true,
        botChat: false,
        home: false,
        running,
        needsYou: null,
        lastActivityAt: null
      }
    }
    const row = (await readBotChats(runtime, bot, null, true)).find((chat) => chat.id === chatId)
    const needsYou = await Promise.resolve(
      runtime.botItems.store().list({
        botId: bot.id,
        statuses: ['needs_you'],
        chatIds: lineage,
        viaHandoff: true,
        limit: 1
      })
    ).then(
      (page) => page.items.length > 0 || (page.counts.needs_you ?? 0) > 0,
      () => null
    )
    return {
      exists: true,
      botChat: row !== undefined,
      home: row?.home === true || lineage.includes(bot.chatSessionId ?? ''),
      running,
      needsYou,
      lastActivityAt: row?.lastActivityAt ?? null
    }
  }

  return {
    facts,
    transcript: async (chatId) => {
      const host = await chatHost(runtime)
      const lineage = lineageOf(host, chatId)
      const bot = botOfSession(runtime.bots, chatId, host)
      const botName = bot?.name ?? 'Bot'
      const journals = await Promise.all(lineage.map((id) => journalOf(host, id)))
      const entries = journals
        .filter((journal) => journal.length > 0)
        .sort((left, right) => left[0].observedAt - right[0].observedAt)
        .flat()
        .flatMap((item) => entriesOf(item, botName))
      const title =
        lineage
          .map((id) => host.deps.store.getRecord(id)?.conversationName)
          .findLast((name): name is string => typeof name === 'string' && name.length > 0) ?? null
      let items: string[] = []
      let workspaces: string[] = []
      if (bot) {
        // Best effort: an archive without its items still keeps the conversation.
        try {
          const page = await runtime.botItems.store().list({
            botId: bot.id,
            statuses: BOT_ITEM_STATUSES,
            chatIds: lineage,
            viaHandoff: true,
            limit: 50
          })
          const views = await runtime.botItems.views(page.items, true)
          const dispatches = new Set<string>()
          items = views.map((item) => {
            const links = item.links.flatMap((link) => {
              if (link.kind === 'dispatch') {
                dispatches.add(link.ref)
                if (link.latest) {
                  dispatches.add(link.latest)
                }
                return []
              }
              return link.kind === 'pr' || link.kind === 'url' ? [link.ref] : []
            })
            return `${formatBotItemNumber(item.number)} ${item.title} (${item.status})${links.length ? `: ${links.join(', ')}` : ''}`
          })
          if (dispatches.size > 0) {
            const work = await runtime.botWork.list(bot.id)
            workspaces = [
              ...new Set(
                work.flatMap((worker) =>
                  dispatches.has(worker.dispatchId) && worker.workspace ? [worker.workspace] : []
                )
              )
            ]
          }
        } catch {
          items = []
        }
      }
      return { title, bot: bot?.name ?? null, entries, workspaces, items }
    },
    delete: async (chatId) => {
      const result = await deleteOrcaChat(runtime, chatId)
      if (result.outcome !== 'deleted') {
        throw new Error(`Delete chat refused: ${result.reason}`)
      }
    }
  }
}
