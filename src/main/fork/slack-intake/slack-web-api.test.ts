import { describe, expect, it } from 'vitest'
import { slackMessageSkipReason } from '../../../shared/fork/slack-intake/slack-intake-poller'
import { SlackWebApi, type SlackFetch } from './slack-web-api'

const respond =
  (body: unknown): SlackFetch =>
  async () =>
    new Response(JSON.stringify(body), { status: 200 })

describe('Slack Web API bot signal', () => {
  it('keeps a person posting through an app a person, and an app with no person a bot', async () => {
    const appMarkers = {
      bot_id: 'B0APP00001',
      app_id: 'A0APP00001',
      bot_profile: { id: 'B0APP00001' }
    }
    const api = new SlackWebApi(
      'xoxp-test',
      respond({
        ok: true,
        messages: [
          { ts: '1800000000.000001', user: 'U0PERSON01', text: 'plain' },
          { ts: '1800000000.000002', user: 'U0PERSON01', text: 'via an app', ...appMarkers },
          {
            ts: '1800000000.000003',
            text: 'webhook',
            subtype: 'bot_message',
            bot_id: 'B0HOOK0001',
            username: 'Person One'
          },
          { ts: '1800000000.000004', text: 'no user', ...appMarkers },
          {
            ts: '1800000000.000005',
            user: 'U0APPBOT01',
            text: 'legacy',
            subtype: 'bot_message',
            bot_id: 'B0APP00001'
          }
        ]
      })
    )
    const messages = await api.history('C0CHANNEL1', '1800000000.000000')
    expect(messages.map(({ ts, isBot, viaApp }) => [ts, isBot, viaApp])).toEqual([
      ['1800000000.000001', false, false],
      ['1800000000.000002', false, true],
      ['1800000000.000003', true, false],
      ['1800000000.000004', true, false],
      ['1800000000.000005', true, false]
    ])
    // A relay bot is matched by bot_id, and its message counts as the name it posts under.
    expect(messages[2].bot).toEqual({ id: 'B0HOOK0001', name: null, postsAs: 'Person One' })
  })

  it('reads a search hit built from blocks or attachments, whose text search leaves empty', async () => {
    const owner = 'U0OWNER01'
    const channel = { id: 'C0CHANNEL1', name: 'eng' }
    const api = new SlackWebApi(
      'xoxp-test',
      respond({
        ok: true,
        messages: {
          paging: { pages: 1 },
          matches: [
            {
              ts: '1800000000.000002',
              user: 'U0PERSON01',
              text: '',
              channel,
              blocks: [
                { type: 'section', text: { type: 'mrkdwn', text: `<@${owner}> please review` } },
                { type: 'context', elements: [{ type: 'mrkdwn', text: '*Sent using* @app' }] }
              ]
            },
            {
              ts: '1800000000.000001',
              user: 'U0PERSON01',
              text: '',
              channel,
              attachments: [{ fallback: 'notice', text: `<@${owner}> took the ticket` }]
            }
          ]
        }
      })
    )
    const hits = await api.search(`<@${owner}>`, 1_799_999_000, 1)
    expect(hits.map(({ text, viaApp }) => [text, viaApp])).toEqual([
      [`<@${owner}> please review\n*Sent using* @app`, true],
      [`<@${owner}> took the ticket`, true]
    ])
    expect(
      slackMessageSkipReason(
        { ...hits[0], kind: 'mention', sources: [] },
        { ownerUserId: owner, excludeUserIds: [] }
      )
    ).toBeNull()
  })

  it('reads is_bot from users.info', async () => {
    expect(
      await new SlackWebApi('xoxp-test', respond({ ok: true, user: { is_bot: true } })).isBotUser(
        'U0APPBOT01'
      )
    ).toBe(true)
    expect(
      await new SlackWebApi('xoxp-test', respond({ ok: true, user: { is_bot: false } })).isBotUser(
        'U0PERSON01'
      )
    ).toBe(false)
  })
})
