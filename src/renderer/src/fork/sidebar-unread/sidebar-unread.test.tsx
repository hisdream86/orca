// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import WorktreeCard from '@/components/sidebar/workspace-card/surface/WorktreeCard'
import { canCollapseSectionHeader } from '@/components/sidebar/worktree-list/rows/header-visuals'
import { getCollapsibleSectionHeaderKeys } from '@/components/sidebar/worktree-list/rows/header-event-guards'
import { resolveCycledWorkspaceRow } from '@/components/sidebar/worktree-list/navigation/worktree-keyboard-cycle'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  FORK_UNREAD_GROUP_KEY,
  prependUnreadGroup
} from '../../../../shared/fork/sidebar-unread/sidebar-unread-group'

const REPO: Repo = {
  id: 'repo',
  path: '/repo',
  displayName: 'orcastra',
  badgeColor: '',
  addedAt: 1
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each(['v1', 'v2'] as const)('draws the dot only on unread titles (%s cards)', (style) => {
  const unread = makeWorktree({
    id: 'repo::/unread',
    repoId: REPO.id,
    displayName: 'unread',
    isUnread: true
  })
  const read = makeWorktree({ id: 'repo::/read', repoId: REPO.id, displayName: 'read' })
  useAppStore.setState({
    settings: getDefaultSettings('/home/test'),
    worktreeCardsIntroChoice: style,
    repos: [REPO],
    worktreesByRepo: { [REPO.id]: [unread, read] }
  })
  const { container } = render(
    <TooltipProvider>
      {[unread, read].map((worktree) => (
        <div key={worktree.id} data-card={worktree.displayName}>
          <WorktreeCard
            worktree={worktree}
            repo={REPO}
            isActive={false}
            nativeDragEnabled={false}
          />
        </div>
      ))}
    </TooltipProvider>
  )

  const dotted = [...container.querySelectorAll('.fork-sidebar-unread-title')]
  expect(dotted.map((title) => title.closest('[data-card]')?.getAttribute('data-card'))).toEqual([
    'unread'
  ])
  expect(dotted[0]?.textContent).toContain('unread')
})

it('folds the Unread group like Pinned and persists the fold', () => {
  const unread = makeWorktree({ id: 'repo::/unread', repoId: REPO.id, isUnread: true })
  const rows = prependUnreadGroup([], {
    unread: [unread],
    listed: [unread],
    repoOf: () => REPO,
    collapsed: false,
    label: 'Unread'
  })
  const header = rows[0]
  expect(header?.type === 'header' && canCollapseSectionHeader(header, false)).toBe(true)
  expect(getCollapsibleSectionHeaderKeys(rows).has(FORK_UNREAD_GROUP_KEY)).toBe(true)

  const set = vi.fn().mockResolvedValue(undefined)
  Reflect.set(window, 'api', { ...window.api, ui: { ...window.api?.ui, set } })
  useAppStore.getState().toggleCollapsedGroup(FORK_UNREAD_GROUP_KEY)
  expect(set).toHaveBeenLastCalledWith({ collapsedGroups: [FORK_UNREAD_GROUP_KEY] })
  expect(useAppStore.getState().collapsedGroups.has(FORK_UNREAD_GROUP_KEY)).toBe(true)
})

it('steps Next/Previous workspace through the Unread rows and on into the projects', () => {
  const first = makeWorktree({ id: 'repo::/first', repoId: REPO.id, isUnread: true })
  const second = makeWorktree({ id: 'repo::/second', repoId: REPO.id, isUnread: true })
  const read = makeWorktree({ id: 'repo::/read', repoId: REPO.id })
  const rows = prependUnreadGroup(
    [
      { type: 'header', key: 'repo:repo', count: 1, icon: { kind: 'project' }, repo: REPO },
      {
        type: 'item',
        rowKey: 'repo:repo:local:repo::/read',
        sectionKey: 'repo:repo',
        worktree: read,
        repo: REPO,
        depth: 0,
        groupDepth: 0,
        isLastLineageChild: true,
        lineageChildCount: 0
      }
    ],
    {
      unread: [first, second],
      listed: [first, second, read],
      repoOf: () => REPO,
      collapsed: false,
      label: 'Unread'
    }
  )
  const step = (from: string, direction: 'up' | 'down') =>
    resolveCycledWorkspaceRow({
      rows,
      pinnedDisplayPolicy: 'single-location',
      activeWorktreeId: from,
      activeWorkspaceExecutionHostId: 'local',
      lastActiveWorkspace: null,
      navHistory: [],
      navHistoryIndex: -1,
      direction
    })?.worktree.id
  expect(step(first.id, 'down')).toBe(second.id)
  expect(step(second.id, 'down')).toBe(read.id)
  expect(step(read.id, 'up')).toBe(second.id)
})
