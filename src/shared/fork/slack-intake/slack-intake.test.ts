import { describe, expect, it, vi } from 'vitest'
import { classifySlackMention, slackMentionSummary } from './slack-intake-classify'
import {
  handOffSlackMention,
  type SlackIntakeSetupResult,
  type SlackIntakeSetupStart,
  type LinkedWorkspace,
  type SlackIntakeWorkspacePort
} from './slack-intake-handoff'
import {
  runSlackIntakeTick,
  SLACK_INTAKE_MAX_ATTEMPTS,
  type SlackHandOffResult,
  type SlackMention
} from './slack-intake-poller'
import {
  matchProjectForPullRequest,
  projectRemoteKeys,
  resolveQuestionProject,
  type SlackIntakeProject
} from './slack-intake-projects'
import {
  applySlackIntakeSettingsPatch,
  normalizeSlackIntakeSettings,
  type SlackIntakeSettings
} from './slack-intake-settings'
import { EMPTY_SLACK_INTAKE_STATE, type SlackIntakeState } from './slack-intake-state'

const OWNER = 'U0OWNER01'
const NOW = 1_800_000_000_000
const NOW_S = NOW / 1000
const SETTINGS: SlackIntakeSettings = normalizeSlackIntakeSettings({
  enabled: true,
  ownerUserId: OWNER,
  defaultProject: 'api'
})

function mention(secondsAgo: number, overrides: Partial<SlackMention> = {}): SlackMention {
  const ts = `${NOW_S - secondsAgo}.000100`
  return {
    channelId: 'C0CHANNEL1',
    channelName: 'eng',
    ts,
    threadTs: ts,
    userId: 'U0ASKER001',
    userName: 'asker',
    isBot: false,
    text: `<@${OWNER}> can you look at this?`,
    permalink: `https://acme.slack.com/archives/C0CHANNEL1/p${ts.replace('.', '')}`,
    ...overrides
  }
}

const DONE: SlackHandOffResult = {
  action: 'skipped',
  detail: 'test',
  summary: '',
  threadUrl: null,
  kind: 'question'
}

function stateAt(secondsAgo: number, extra: Partial<SlackIntakeState> = {}): SlackIntakeState {
  return { ...EMPTY_SLACK_INTAKE_STATE, watermarkTs: `${NOW_S - secondsAgo}.000000`, ...extra }
}

describe('Slack intake poller', () => {
  it('starts from now on first run, handing nothing off', async () => {
    const handOff = vi.fn()
    const search = vi.fn()
    const { state, handedOff } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: EMPTY_SLACK_INTAKE_STATE,
      nowMs: NOW,
      searchMentions: search,
      handOff
    })
    expect(handedOff).toBe(0)
    expect(search).not.toHaveBeenCalled()
    expect(state.watermarkTs).toBe(`${NOW_S}.000000`)
  })

  it('reads an overlap before the watermark, bounded by the max age', async () => {
    const search = vi.fn(async () => [])
    await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(60),
      nowMs: NOW,
      searchMentions: search,
      handOff: vi.fn()
    })
    expect(search).toHaveBeenLastCalledWith(NOW_S - 60 - 600)
    await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(3 * 86400),
      nowMs: NOW,
      searchMentions: search,
      handOff: vi.fn()
    })
    expect(search).toHaveBeenLastCalledWith(NOW_S - 24 * 3600)
  })

  it('hands off oldest first, at most five, and never twice', async () => {
    const mentions = [9, 3, 7, 1, 5, 8, 2].map((ago) => mention(ago * 10))
    const handled: string[] = []
    const handOff = vi.fn(async (m: SlackMention) => {
      handled.push(m.ts)
      return DONE
    })
    const first = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(200),
      nowMs: NOW,
      searchMentions: async () => mentions,
      handOff
    })
    expect(handled).toEqual([90, 80, 70, 50, 30].map((ago) => `${NOW_S - ago}.000100`))
    expect(first.state.watermarkTs).toBe(`${NOW_S - 30}.000100`)
    // The overlap returns the same messages; the ledger lets only the remaining two through.
    await runSlackIntakeTick({
      settings: SETTINGS,
      state: first.state,
      nowMs: NOW + 60_000,
      searchMentions: async () => mentions,
      handOff
    })
    expect(handled).toHaveLength(7)
    expect(new Set(handled).size).toBe(7)
  })

  it('stops at the first failed hand-off so the watermark never passes it, then retries it', async () => {
    const [older, failing, newer] = [mention(30), mention(20), mention(10)]
    let fail = true
    const handOff = vi.fn(async (m: SlackMention) => {
      if (m.ts === failing.ts && fail) {
        throw new Error('create failed')
      }
      return DONE
    })
    const first = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(100),
      nowMs: NOW,
      searchMentions: async () => [newer, failing, older],
      handOff
    })
    expect(first.failure).toBe('create failed')
    expect(first.state.watermarkTs).toBe(older.ts)
    expect(handOff).toHaveBeenCalledTimes(2)
    expect(first.state.recent[0]).toMatchObject({ ts: failing.ts, action: 'failed' })
    fail = false
    const second = await runSlackIntakeTick({
      settings: SETTINGS,
      state: first.state,
      nowMs: NOW + 60_000,
      searchMentions: async () => [newer, failing, older],
      handOff
    })
    expect(handOff.mock.calls.map(([m]) => m.ts).slice(2)).toEqual([failing.ts, newer.ts])
    expect(second.state.watermarkTs).toBe(newer.ts)
    expect(second.state.recent.filter((o) => o.ts === failing.ts)).toHaveLength(1)
  })

  it('gives up on a mention after repeated failures instead of wedging the queue', async () => {
    const stuck = mention(10)
    let state = stateAt(100)
    for (let attempt = 0; attempt < SLACK_INTAKE_MAX_ATTEMPTS; attempt += 1) {
      state = (
        await runSlackIntakeTick({
          settings: SETTINGS,
          state,
          nowMs: NOW + attempt * 60_000,
          searchMentions: async () => [stuck],
          handOff: async () => {
            throw new Error('boom')
          }
        })
      ).state
    }
    expect(state.watermarkTs).toBe(stuck.ts)
    expect(state.recent[0]).toMatchObject({ action: 'skipped' })
  })

  it('passes over own, bot, excluded and stale messages without a hand-off', async () => {
    const handOff = vi.fn(async () => DONE)
    const { state } = await runSlackIntakeTick({
      settings: SETTINGS,
      state: stateAt(25 * 3600),
      nowMs: NOW,
      searchMentions: async () => [
        mention(50, { userId: OWNER }),
        mention(40, { isBot: true }),
        mention(30, { userId: 'U01U66ZPHFG' }),
        mention(20, { text: 'no mention here' }),
        mention(25 * 3600)
      ],
      handOff
    })
    expect(handOff).not.toHaveBeenCalled()
    expect(state.watermarkTs).toBe(`${NOW_S - 20}.000100`)
    expect(state.recent).toEqual([])
  })
})

describe('Slack intake classification', () => {
  it('makes a PR review from a PR link in the mention or the thread root, else a question', () => {
    const pr = '<https://github.com/acme/api/pull/42|acme/api#42>'
    expect(classifySlackMention(`<@${OWNER}> review ${pr} please`, '')).toEqual({
      kind: 'pr-review',
      pr: {
        host: 'github.com',
        owner: 'acme',
        repo: 'api',
        number: 42,
        url: 'https://github.com/acme/api/pull/42'
      }
    })
    expect(classifySlackMention(`<@${OWNER}> thoughts?`, `deploying ${pr}`).kind).toBe('pr-review')
    expect(
      classifySlackMention(`<@${OWNER}> see https://github.com/acme/api/issues/42`, '').kind
    ).toBe('question')
    expect(classifySlackMention('https://github.acme.io/team/svc/pull/7', '')).toMatchObject({
      pr: { host: 'github.acme.io', repo: 'svc', number: 7 }
    })
  })

  it('summarizes without mentions, links or markup, falling back to the root', () => {
    expect(slackMentionSummary(`<@${OWNER}> *why* does <#C1|deploy> fail?`)).toBe(
      'why does #deploy fail?'
    )
    expect(slackMentionSummary(`<@${OWNER}>`, 'Build is red on main')).toBe('Build is red on main')
  })
})

const project = (id: string, extra: Partial<SlackIntakeProject> = {}): SlackIntakeProject => ({
  id,
  path: `/src/${id}`,
  displayName: id,
  kind: 'git',
  ...extra
})

describe('Slack intake project matching', () => {
  const pr = { host: 'github.com', owner: 'acme', repo: 'api' }

  it('picks the one project whose git remote is the PR repository', () => {
    const api = project('api', {
      gitRemoteIdentity: {
        canonicalKey: 'github.com/Acme/API',
        remoteName: 'origin',
        remoteUrl: ''
      }
    })
    const web = project('web')
    expect(
      matchProjectForPullRequest(
        [
          { project: api, remoteKeys: projectRemoteKeys(api) },
          { project: web, remoteKeys: projectRemoteKeys(web, ['git@github.com:acme/web.git']) }
        ],
        pr
      )
    ).toBe(api)
    const clone = project('api-2')
    expect(
      matchProjectForPullRequest(
        [{ project: clone, remoteKeys: projectRemoteKeys(clone, ['git@github.com:acme/api.git']) }],
        pr
      )
    ).toBe(clone)
  })

  it('refuses to guess between several clones of the PR repository', () => {
    const one = project('one')
    const two = project('two')
    const keys = ['https://github.com/acme/api.git']
    expect(
      matchProjectForPullRequest(
        [
          { project: one, remoteKeys: projectRemoteKeys(one, keys) },
          { project: two, remoteKeys: projectRemoteKeys(two, keys) }
        ],
        pr
      )
    ).toBeNull()
  })

  it('maps questions by channel id or name, then the default project, else skips with a reason', () => {
    const projects = [project('api'), project('web', { displayName: 'Web App' })]
    const settings = {
      channelProjects: { 'eng-web': 'web app', C0CHANNEL9: 'api' },
      defaultProject: null
    }
    expect(
      resolveQuestionProject(projects, settings, { id: 'C0OTHER01', name: 'eng-web' })
    ).toMatchObject({
      project: projects[1],
      source: 'channel'
    })
    expect(
      resolveQuestionProject(projects, settings, { id: 'C0CHANNEL9', name: null }).project
    ).toBe(projects[0])
    expect(
      resolveQuestionProject(
        projects,
        { ...settings, defaultProject: '/src/api' },
        { id: 'C0X0000001', name: 'x' }
      )
    ).toMatchObject({ project: projects[0], source: 'default' })
    expect(resolveQuestionProject(projects, settings, { id: 'C0X0000001', name: 'x' })).toEqual({
      project: null,
      reason: 'no channel mapping or default project set'
    })
  })
})

function port(
  linked: Record<string, LinkedWorkspace[]> = {},
  setup: SlackIntakeSetupStart = { state: 'none' },
  setupExit: SlackIntakeSetupResult = { exitCode: 0 }
) {
  type Create = Parameters<SlackIntakeWorkspacePort['createWorkspace']>[0]
  const order: string[] = []
  const ports = {
    order,
    listProjects: vi.fn(async () => [
      project('api', {
        gitRemoteIdentity: {
          canonicalKey: 'github.com/acme/api',
          remoteName: 'origin',
          remoteUrl: ''
        }
      })
    ]),
    projectRemoteUrls: vi.fn(async (): Promise<string[]> => []),
    findLinkedWorkspaces: vi.fn(async (url: string) =>
      Object.entries(linked).flatMap(([key, list]) => (url.includes(key) ? list : []))
    ),
    sendToAgent: vi.fn(async (_terminal: string, _agent: string, _text: string) => true),
    launchAgent: vi.fn(async (_workspace: { id: string }, _agent: string, _prompt: string) => {
      order.push('agent')
    }),
    linkReference: vi.fn(async (_workspace: LinkedWorkspace, _item: unknown) => true),
    createWorkspace: vi.fn(async (input: Create) => {
      order.push('create')
      return { id: 'new-ws', name: input.displayName, setup }
    }),
    waitForSetup: vi.fn(async (_terminal: string) => {
      order.push('setup')
      return setupExit
    })
  }
  return ports satisfies SlackIntakeWorkspacePort
}

const workspace = (agents: LinkedWorkspace['agents']): LinkedWorkspace => ({
  id: 'ws-1',
  name: 'review api#42',
  kind: 'worktree',
  archived: false,
  agents
})

describe('Slack intake hand-off', () => {
  const prMention = mention(10, { text: `<@${OWNER}> <https://github.com/acme/api/pull/42>` })

  it('delivers to the running agent of a workspace already linked to this thread', async () => {
    const ports = port({
      'C0CHANNEL1/p': [workspace([{ terminal: 'term-1', live: true, agent: 'codex' }])]
    })
    const result = await handOffSlackMention({
      mention: mention(10),
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(result).toMatchObject({ action: 'delivered', workspaceId: 'ws-1' })
    expect(ports.sendToAgent).toHaveBeenCalledWith(
      'term-1',
      'codex',
      expect.stringContaining('can you look')
    )
    expect(ports.createWorkspace).not.toHaveBeenCalled()
    expect(ports.launchAgent).not.toHaveBeenCalled()
  })

  it('finds the workspace by its PR, starts an agent when none runs, and links the thread', async () => {
    const ports = port({
      'pull/42': [workspace([{ terminal: 'term-1', live: false, agent: 'claude' }])]
    })
    const result = await handOffSlackMention({
      mention: prMention,
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(result).toMatchObject({ action: 'delivered', kind: 'pr-review' })
    expect(ports.launchAgent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ws-1' }),
      'claude',
      expect.any(String)
    )
    expect(ports.linkReference).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ws-1' }),
      expect.objectContaining({
        provider: 'slack',
        identifier: `C0CHANNEL1/${prMention.threadTs}`,
        title: '#eng · thread'
      })
    )
  })

  it('creates a review workspace in the PR project, linking the PR and the thread', async () => {
    const ports = port()
    const result = await handOffSlackMention({
      mention: prMention,
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(result).toMatchObject({ action: 'created', workspaceId: 'new-ws' })
    const input = ports.createWorkspace.mock.calls[0][0]
    expect(input).toMatchObject({
      name: 'review-api-42',
      displayName: 'review api#42',
      linkedPR: 42,
      agent: 'claude'
    })
    expect(input.linkedItems.map((item: { provider: string }) => item.provider)).toEqual([
      'github',
      'slack'
    ])
    const prompt = ports.launchAgent.mock.calls[0][2]
    expect(prompt).toContain('https://github.com/acme/api/pull/42')
    expect(prompt).toContain('Do not post')
    expect(ports.order).toEqual(['create', 'agent'])
  })

  it('starts the agent only after setup finishes', async () => {
    const ports = port({}, { state: 'running', terminal: 'setup-1' })
    const result = await handOffSlackMention({
      mention: prMention,
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(ports.waitForSetup).toHaveBeenCalledWith('setup-1')
    expect(ports.order).toEqual(['create', 'setup', 'agent'])
    expect(result).toMatchObject({ action: 'created', setup: 'setup finished' })
  })

  it('keeps the workspace and starts the agent when setup fails, recording the failure', async () => {
    const ports = port({}, { state: 'running', terminal: 'setup-1' }, { exitCode: 2 })
    const result = await handOffSlackMention({
      mention: prMention,
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(ports.order).toEqual(['create', 'setup', 'agent'])
    expect(result).toMatchObject({
      action: 'created',
      workspaceId: 'new-ws',
      setup: 'setup failed (exit 2)'
    })
    expect(result.detail).toContain('setup failed (exit 2)')
  })

  it('records a setup the project policy skipped without waiting on it', async () => {
    const ports = port({}, { state: 'skipped', reason: 'not approved' })
    const result = await handOffSlackMention({
      mention: prMention,
      thread: [],
      settings: SETTINGS,
      port: ports
    })
    expect(ports.waitForSetup).not.toHaveBeenCalled()
    expect(ports.order).toEqual(['create', 'agent'])
    expect(result.setup).toBe('setup skipped: not approved')
  })

  it('skips a question with no project and records why', async () => {
    const ports = port()
    const result = await handOffSlackMention({
      mention: mention(10),
      thread: [],
      settings: { ...SETTINGS, defaultProject: null },
      port: ports
    })
    expect(result).toMatchObject({
      action: 'skipped',
      detail: 'no channel mapping or default project set'
    })
    expect(ports.createWorkspace).not.toHaveBeenCalled()
  })
})

describe('Slack intake settings', () => {
  it('normalizes stored settings and never lets a patch set the owner', () => {
    const settings = normalizeSlackIntakeSettings({
      pollIntervalSeconds: 5,
      maxAgeHours: 'x',
      excludeUserIds: ['u0abcdef1', 'bad'],
      channelProjects: { '#Eng': 'api', C0ABCDEF1: 'web', '!!': 'x' },
      agent: 'not-an-agent'
    })
    expect(settings).toMatchObject({
      enabled: false,
      pollIntervalSeconds: 30,
      maxAgeHours: 24,
      excludeUserIds: ['U0ABCDEF1'],
      channelProjects: { eng: 'api', C0ABCDEF1: 'web' },
      agent: 'claude'
    })
    expect(normalizeSlackIntakeSettings(null).excludeUserIds).toEqual(['U01U66ZPHFG'])
    expect(
      applySlackIntakeSettingsPatch(SETTINGS, { ownerUserId: 'U0EVIL0001', enabled: false })
    ).toMatchObject({
      ownerUserId: OWNER,
      enabled: false
    })
  })
})
