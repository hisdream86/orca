import { useMemo } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  FORK_UNREAD_GROUP_KEY,
  prependUnreadGroup,
  splitUnreadWorktrees
} from '../../../../shared/fork/sidebar-unread/sidebar-unread-group'
import type { HostSectionRow } from '../../../../shared/sidebar-list/hosts/host-section-rows'
import type { RepoOfWorktree } from '../../../../shared/sidebar-list/row-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { sidebarUnreadText } from './sidebar-unread-text'

/** The planner's input: unread workspaces leave their projects, so none is listed twice. */
export function withoutUnread(worktrees: Worktree[]): Worktree[] {
  return splitUnreadWorktrees(worktrees).read
}

/** The Unread group above the sectioned rows. */
export function useRows(
  sectionRows: HostSectionRow[],
  args: {
    readonly worktrees: Worktree[]
    readonly effectiveCollapsedGroups: ReadonlySet<string>
    readonly defaultHostId: ExecutionHostId
  },
  repoOf: RepoOfWorktree,
  hostLabelById?: ReadonlyMap<string, string>
): HostSectionRow[] {
  const { worktrees, defaultHostId } = args
  const collapsed = args.effectiveCollapsedGroups.has(FORK_UNREAD_GROUP_KEY)
  const unread = useMemo(() => splitUnreadWorktrees(worktrees).unread, [worktrees])
  return useMemo(
    () =>
      prependUnreadGroup(sectionRows, {
        unread,
        listed: worktrees,
        repoOf,
        collapsed,
        label: sidebarUnreadText('groupLabel'),
        hostLabels: { byId: hostLabelById, defaultHostId }
      }),
    [sectionRows, unread, worktrees, repoOf, collapsed, hostLabelById, defaultHostId]
  )
}
