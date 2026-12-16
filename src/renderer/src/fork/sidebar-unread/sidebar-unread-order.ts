import type { AppState } from '@/store/types'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import {
  FORK_UNREAD_GROUP_KEY,
  prependUnreadGroup,
  splitUnreadWorktrees
} from '../../../../shared/fork/sidebar-unread/sidebar-unread-group'
import { createHostScopedRepoOf } from '../../../../shared/sidebar-list/feed/sidebar-feed-index'
import type { HostSectionRow } from '../../../../shared/sidebar-list/hosts/host-section-rows'
import type { ProjectWindowScope } from '../../../../shared/sidebar-list/project-window-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import { sidebarUnreadText } from './sidebar-unread-text'

/** Wraps the unmounted list's row builder: unread rows leave their projects for the Unread group. */
export function withSidebarUnreadGroup<S, Rest extends unknown[]>(
  compute: (
    state: AppState,
    statuses: S,
    visibleWorktrees: readonly Worktree[],
    projectWindowScope?: ProjectWindowScope,
    ...rest: Rest
  ) => HostSectionRow[],
  state: AppState,
  statuses: S,
  visibleWorktrees: readonly Worktree[],
  projectWindowScope?: ProjectWindowScope,
  ...rest: Rest
): HostSectionRow[] {
  const split = splitUnreadWorktrees([...visibleWorktrees])
  const rows = compute(state, statuses, split.read, projectWindowScope, ...rest)
  if (projectWindowScope?.kind === 'pending') {
    return rows
  }
  return prependUnreadGroup(rows, {
    unread: split.unread,
    listed: visibleWorktrees,
    repoOf: createHostScopedRepoOf(state.repos, getIndexedRepoMap(state.repos)),
    collapsed: state.collapsedGroups.has(FORK_UNREAD_GROUP_KEY),
    label: sidebarUnreadText('groupLabel')
  })
}
