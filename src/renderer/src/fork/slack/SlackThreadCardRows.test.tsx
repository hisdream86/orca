// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { slackThreadReference } from '../../../../shared/fork/slack/slack-thread-url'
import type { SlackCardSettings } from '../../../../shared/fork/slack/slack-card-settings'
import type { ForkSlackApi } from '../../../../shared/fork/slack/slack-fork-api'
import type { ForkCoderTunnelApi } from '../../../../shared/fork/coder-tunnel/coder-tunnel-fork-api'
import type { ForkWorkspaceIdleApi } from '../../../../shared/fork/workspace-idle/workspace-idle-fork-api'
import { resetSlackCardSettingsForTests } from './slack-card-settings-client'
import { SlackThreadCardRows } from './SlackThreadCardRows'

const openAppHttpLink = vi.hoisted(() => vi.fn())
vi.mock('@/lib/browser/navigation/app-http-link-open', async (original) => ({
  ...(await original<object>()),
  openAppHttpLink
}))

const thread = (n: number, title?: string) => ({
  ...slackThreadReference(`https://acme.slack.com/archives/C0123ABCD/p170000000012345${n}`),
  ...(title ? { title } : {})
})

function installApi(settings: SlackCardSettings, openInApp: boolean) {
  let notify: ((next: SlackCardSettings) => void) | null = null
  const api: ForkSlackApi = {
    openThreadInApp: vi.fn(async () => openInApp),
    getTeamIds: vi.fn(async () => ({})),
    setTeamIds: vi.fn(async (ids) => ids),
    getCardSettings: vi.fn(async () => settings),
    updateCardSettings: vi.fn(async (patch) => ({ ...settings, ...patch })),
    onCardSettingsChanged: (listener) => {
      notify = listener
      return () => undefined
    }
  }
  const unused = async (): Promise<never> => {
    throw new Error('not used by card rows')
  }
  const coderTunnel: ForkCoderTunnelApi = {
    status: unused,
    set: unused,
    clear: unused,
    retry: unused,
    onChanged: () => () => undefined
  }
  const workspaceIdle: ForkWorkspaceIdleApi = {
    getSettings: unused,
    updateSettings: unused,
    onSettingsChanged: () => () => undefined
  }
  window.orcaFork = { slack: api, coderTunnel, workspaceIdle }
  return { api, changed: (next: SlackCardSettings) => act(() => notify?.(next)) }
}

function renderRows(items: ReturnType<typeof thread>[]) {
  const workspace = makeWorktree({ id: 'repo::/wt', repoId: 'repo', linkedItems: items })
  return render(
    <TooltipProvider>
      <SlackThreadCardRows workspace={workspace} />
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  resetSlackCardSettingsForTests()
  delete window.orcaFork
  openAppHttpLink.mockReset()
})

it('collapses past three threads into "+N more" and expands in place', async () => {
  installApi({ showThreadsOnCards: true }, true)
  renderRows([1, 2, 3, 4, 5].map((n) => thread(n, `topic ${n}`)))
  expect(await screen.findAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '+3 more' }))
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'topic 1',
    'topic 2',
    'topic 3',
    'topic 4',
    'topic 5'
  ])
})

it('shows exactly three threads without a "more" control', async () => {
  installApi({ showThreadsOnCards: true }, true)
  renderRows([1, 2, 3].map((n) => thread(n)))
  expect(await screen.findAllByRole('listitem')).toHaveLength(3)
  expect(screen.queryByRole('button', { name: /more/ })).toBeNull()
})

it('falls back to "channel · date" when a thread has no label', async () => {
  installApi({ showThreadsOnCards: true }, true)
  renderRows([thread(1)])
  const row = await screen.findByRole('listitem')
  expect(row.textContent).toBe('C0123ABCD · 2023-11-14 22:13 UTC')
})

it('opens the Slack app first and the system browser when the app cannot take it', async () => {
  const { api } = installApi({ showThreadsOnCards: true }, true)
  const item = thread(1, 'deploy')
  renderRows([item])
  fireEvent.click(await screen.findByRole('listitem'))
  await waitFor(() => expect(api.openThreadInApp).toHaveBeenCalledWith(item.url))
  expect(openAppHttpLink).not.toHaveBeenCalled()

  cleanup()
  resetSlackCardSettingsForTests()
  installApi({ showThreadsOnCards: true }, false)
  renderRows([item])
  fireEvent.click(await screen.findByRole('listitem'))
  await waitFor(() =>
    expect(openAppHttpLink).toHaveBeenCalledWith(item.url, {
      worktreeId: 'repo::/wt',
      destination: 'system'
    })
  )
})

it('renders nothing while the setting is off, and follows a change from another writer', async () => {
  const { api, changed } = installApi({ showThreadsOnCards: false }, true)
  renderRows([thread(1, 'deploy')])
  await waitFor(() => expect(api.getCardSettings).toHaveBeenCalled())
  await act(async () => undefined)
  expect(screen.queryByRole('list')).toBeNull()
  changed({ showThreadsOnCards: true })
  expect(await screen.findByRole('listitem')).toHaveProperty('textContent', 'deploy')
})
