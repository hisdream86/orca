import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getWorkspaceReferenceIdentity,
  matchesWorkspaceReferenceQuery,
  parseWorkspaceReferenceQuery,
  parseWorkspaceReferenceUrl
} from '../../workspace-attachments/workspace-reference-identity'
import { normalizeWorkspaceAttachments } from '../../workspace-attachments/workspace-attachment-normalization'
import { mergeWorkspaceAttachmentMutation } from '../../workspace-attachments/workspace-attachment-mutation'
import {
  normalizeSlackReferenceLabel,
  normalizeSlackTeamIds,
  slackThreadAppDeepLink
} from './slack-thread-url'
import { readSlackTeamIds, slackTeamIdsFilePath, writeSlackTeamIds } from './slack-team-ids-store'

const ROOT = 'https://acme.slack.com/archives/C0123ABCD/p1700000000123456'
const REPLY = `https://acme.slack.com/archives/C0123ABCD/p1700000999000001?thread_ts=1700000000.123456&cid=C0123ABCD`
const CLIENT = 'https://app.slack.com/client/T0ABCDEF1/C0123ABCD/thread/C0123ABCD-1700000000.123456'

describe('Slack thread reference URLs', () => {
  it('reads a message permalink as the thread rooted at that message', () => {
    expect(parseWorkspaceReferenceUrl(ROOT)).toEqual({
      provider: 'slack',
      type: 'issue',
      number: 0,
      identifier: 'C0123ABCD/1700000000.123456',
      url: `${ROOT}?thread_ts=1700000000.123456&cid=C0123ABCD`
    })
  })

  it('treats root, reply and app client links to one thread as one reference', () => {
    const identity = getWorkspaceReferenceIdentity(parseWorkspaceReferenceUrl(ROOT))
    expect(getWorkspaceReferenceIdentity(parseWorkspaceReferenceUrl(REPLY))).toBe(identity)
    expect(getWorkspaceReferenceIdentity(parseWorkspaceReferenceUrl(CLIENT))).toBe(identity)
    const other = parseWorkspaceReferenceUrl(
      'https://acme.slack.com/archives/C0123ABCD/p1700000001000000'
    )
    expect(getWorkspaceReferenceIdentity(other)).not.toBe(identity)
  })

  it('keeps several threads through storage normalization and finds each by URL', () => {
    const second = 'https://acme.slack.com/archives/G0999ZZZZ/p1700000555000000'
    const stored = normalizeWorkspaceAttachments(
      JSON.parse(
        JSON.stringify([ROOT, REPLY, second].map((url) => parseWorkspaceReferenceUrl(url)))
      )
    )
    expect(stored.map((item) => item.identifier)).toEqual([
      'C0123ABCD/1700000000.123456',
      'G0999ZZZZ/1700000555.000000'
    ])
    const query = parseWorkspaceReferenceQuery(CLIENT)
    expect(stored.filter((item) => matchesWorkspaceReferenceQuery(item, query))).toHaveLength(1)
  })

  it.each([
    'https://acme.slack.com/archives/C0123ABCD',
    'https://acme.slack.com/archives/C0123ABCD/p17000',
    'https://acme.slack.com/archives/C0123ABCD/p1700000000123456?thread_ts=bogus',
    'https://app.slack.com/client/T0ABCDEF1/C0123ABCD',
    'https://slack.com.evil.example/archives/C0123ABCD/p1700000000123456'
  ])('rejects %s, which names no thread', (link) => {
    expect(() => parseWorkspaceReferenceUrl(link)).toThrow()
  })

  it('builds an app deep link from the link team or a saved host mapping', () => {
    const deepLink =
      'slack://channel?team=T0ABCDEF1&id=C0123ABCD&message=1700000000.123456&thread_ts=1700000000.123456'
    expect(slackThreadAppDeepLink(ROOT)).toBeNull()
    expect(slackThreadAppDeepLink(CLIENT)).toBe(deepLink)
    expect(slackThreadAppDeepLink(REPLY, { 'acme.slack.com': 'T0ABCDEF1' })).toBe(deepLink)
    expect(slackThreadAppDeepLink(ROOT, { 'other.slack.com': 'T0ABCDEF1' })).toBeNull()
  })

  it('keeps only workspace hosts mapped to well-formed team IDs', () => {
    expect(
      normalizeSlackTeamIds({
        'https://Acme.Slack.com/archives/C1': 't0abcdef1',
        'slack.com': 'T0ABCDEF1',
        'app.slack.com': 'T0ABCDEF1',
        'acme.slack.com.evil.example': 'T0ABCDEF1',
        'beta.slack.com': 'not-a-team',
        'grid.enterprise.slack.com': 'E0B6XNA3W'
      })
    ).toEqual({ 'acme.slack.com': 'T0ABCDEF1', 'grid.enterprise.slack.com': 'E0B6XNA3W' })
    expect(normalizeSlackTeamIds('acme.slack.com')).toEqual({})
  })

  it('renames and clears a thread label through a concurrent merge', () => {
    const thread = parseWorkspaceReferenceUrl(ROOT)
    const other = parseWorkspaceReferenceUrl(
      'https://acme.slack.com/archives/G0999ZZZZ/p1700000555000000'
    )
    const label = normalizeSlackReferenceLabel('  #eng \n review  ')
    expect(label).toBe('#eng review')
    const renamed = mergeWorkspaceAttachmentMutation(
      [thread],
      [thread, other],
      [{ ...thread, title: label }]
    )
    expect(renamed.map((item) => item.title)).toEqual(['#eng review', undefined])
    const cleared = mergeWorkspaceAttachmentMutation(renamed, renamed, [
      { ...thread, title: undefined },
      other
    ])
    expect(normalizeWorkspaceAttachments(cleared).map((item) => item.title)).toEqual([
      undefined,
      undefined
    ])
  })

  it('round-trips saved team IDs through the fork file, dropping malformed entries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'slack-team-ids-'))
    try {
      expect(await readSlackTeamIds(dir)).toEqual({})
      await writeSlackTeamIds(dir, { 'Acme.slack.com': 't0abcdef1', 'slack.com': 'T0ABCDEF1' })
      expect(JSON.parse(readFileSync(slackTeamIdsFilePath(dir), 'utf8'))).toEqual({
        'acme.slack.com': 'T0ABCDEF1'
      })
      expect(await readSlackTeamIds(dir)).toEqual({ 'acme.slack.com': 'T0ABCDEF1' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
