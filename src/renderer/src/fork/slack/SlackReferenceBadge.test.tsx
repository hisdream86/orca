// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import WorktreeCard from '@/components/sidebar/workspace-card/surface/WorktreeCard'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { Repo } from '../../../../shared/repository/repo-types'
import { slackThreadReference } from '../../../../shared/fork/slack/slack-thread-url'
import type { SlackCardSettings } from '../../../../shared/fork/slack/slack-card-settings'
import type { ForkSlackApi } from '../../../../shared/fork/slack/slack-fork-api'
import { resetSlackCardSettingsForTests } from './slack-card-settings-client'
import { newestSlackThreadsFirst } from './SlackReferenceBadge'

const REPO: Repo = { id: 'repo', path: '/repo', displayName: 'Sample', badgeColor: '', addedAt: 1 }

// Message ts grows with n, so the highest n is the newest thread.
const thread = (n: number, title?: string) => ({
  ...slackThreadReference(`https://acme.slack.com/archives/C0123ABCD/p17000000001234${n}0`),
  ...(title ? { title } : {})
})
const THREADS = [
  thread(1, '#api · deploy review'),
  thread(4, '#api · rate limits'),
  thread(5, '#support-kr · 13:15'),
  thread(2, '#incidents · 502s'),
  thread(3, 'DM · Dana · 11:40')
]

function installSlackApi(settings: SlackCardSettings) {
  let notify: ((next: SlackCardSettings) => void) | null = null
  const api: ForkSlackApi = {
    openThreadInApp: vi.fn(async () => true),
    getTeamIds: vi.fn(async () => ({})),
    setTeamIds: vi.fn(async (ids) => ids),
    getCardSettings: vi.fn(async () => settings),
    updateCardSettings: vi.fn(async (patch) => ({ ...settings, ...patch })),
    onCardSettingsChanged: (listener) => {
      notify = listener
      return () => undefined
    }
  }
  // Only the Slack bridge is read here; other fork bridges stay absent.
  Object.assign(window, { orcaFork: { slack: api } })
  return { api, changed: (next: SlackCardSettings) => act(() => notify?.(next)) }
}

function renderCard(linkedItems = THREADS) {
  const worktree = makeWorktree({
    id: `${REPO.id}::/repo/feature`,
    repoId: REPO.id,
    displayName: 'feature',
    linkedItems
  })
  const updateWorktreeMeta = vi.fn<AppState['updateWorktreeMeta']>(async () => ({ ok: true }))
  useAppStore.setState({
    settings: getDefaultSettings('/home/test'),
    worktreeCardsIntroChoice: 'v2',
    worktreeCardProperties: ['status', 'inline-agents', 'issue'],
    repos: [REPO],
    worktreesByRepo: { [REPO.id]: [worktree] },
    activeWorktreeId: null,
    updateWorktreeMeta
  })
  const view = render(
    <TooltipProvider>
      <WorktreeCard worktree={worktree} repo={REPO} isActive={false} nativeDragEnabled={false} />
    </TooltipProvider>
  )
  return { ...view, updateWorktreeMeta }
}

const badge = () => screen.getByRole('button', { name: /^Linked Slack threads/ })
const threadList = () => screen.queryByRole('list', { name: 'Linked Slack threads' })

afterEach(() => {
  cleanup()
  resetSlackCardSettingsForTests()
  Reflect.deleteProperty(window, 'orcaFork')
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('orders threads newest message first, unparsable ones last linked first', () => {
  const odd = { ...thread(9), identifier: 'not-a-thread', title: 'odd' }
  const odder = { ...odd, title: 'odder', url: 'https://acme.slack.com/x' }
  expect(newestSlackThreadsFirst([odd, ...THREADS, odder]).map((item) => item.title)).toEqual([
    '#support-kr · 13:15',
    '#api · rate limits',
    'DM · Dana · 11:40',
    '#incidents · 502s',
    '#api · deploy review',
    'odder',
    'odd'
  ])
})

it('draws one badge with the count and the latest thread, and no rows on the card', async () => {
  const { container } = renderCard()
  const trigger = badge()
  expect(trigger.getAttribute('aria-label')).toBe(
    'Linked Slack threads (5), latest: #support-kr · 13:15'
  )
  await waitFor(() => expect(trigger.textContent).toBe('5#support-kr · 13:15'))
  expect(container.querySelectorAll('[data-slack-reference-badge]')).toHaveLength(1)
  expect(container.querySelector('li, [role="listitem"]')).toBeNull()
})

it('hides the latest hint when the setting is off, and follows a change from another writer', async () => {
  const { api, changed } = installSlackApi({ showThreadsOnCards: false })
  renderCard()
  await waitFor(() => expect(api.getCardSettings).toHaveBeenCalled())
  await act(async () => undefined)
  expect(badge().textContent).toBe('5')
  changed({ showThreadsOnCards: true })
  expect(badge().textContent).toBe('5#support-kr · 13:15')
})

it('opens the list on click without selecting the card; Esc and an outside click close it', async () => {
  renderCard()
  fireEvent.click(badge())
  const list = await screen.findByRole('list', { name: 'Linked Slack threads' })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((row) => row.textContent)
  ).toEqual([
    '#support-kr · 13:15',
    '#api · rate limits',
    'DM · Dana · 11:40',
    '#incidents · 502s',
    '#api · deploy review'
  ])
  expect(useAppStore.getState().activeWorktreeId).toBeNull()

  fireEvent.keyDown(list, { key: 'Escape' })
  await waitFor(() => expect(threadList()).toBeNull())

  fireEvent.click(badge())
  await screen.findByRole('list', { name: 'Linked Slack threads' })
  // Radix listens for outside presses from the next task, and dismisses on the press's click.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  fireEvent.pointerDown(document.body)
  fireEvent.click(document.body)
  await waitFor(() => expect(threadList()).toBeNull())
  expect(useAppStore.getState().activeWorktreeId).toBeNull()
})

it('opens an entry in the Slack app and closes the list', async () => {
  const { api } = installSlackApi({ showThreadsOnCards: true })
  renderCard()
  fireEvent.click(badge())
  fireEvent.click(await screen.findByRole('button', { name: 'Open DM · Dana · 11:40' }))
  await waitFor(() => expect(api.openThreadInApp).toHaveBeenCalledWith(THREADS[4].url))
  await waitFor(() => expect(threadList()).toBeNull())
})

it('keeps copy and unlink on a row menu, opened by right-click', async () => {
  installSlackApi({ showThreadsOnCards: true })
  const writeClipboardText = vi.fn(async () => undefined)
  Object.assign(window, { api: { ...window.api, ui: { ...window.api?.ui, writeClipboardText } } })
  const { updateWorktreeMeta } = renderCard()
  fireEvent.click(badge())
  const row = (await screen.findAllByRole('listitem'))[0]

  fireEvent.contextMenu(row)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }))
  await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith(THREADS[2].url))

  fireEvent.contextMenu(row)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Unlink from workspace' }))
  await waitFor(() => expect(updateWorktreeMeta).toHaveBeenCalledTimes(1))
  const edits = updateWorktreeMeta.mock.calls[0]?.[1]
  expect(edits?.linkedItems?.map((item) => item.title)).toEqual(
    THREADS.filter((item) => item !== THREADS[2]).map((item) => item.title)
  )
})
