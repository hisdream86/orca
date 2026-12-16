import type { ExecutionHostId } from '../../execution-host/execution-host'
import type { HostSectionRow } from '../../sidebar-list/hosts/host-section-rows'
import { getMixedWorktreeHostContextLabels } from '../../sidebar-list/hosts/host-labels'
import type { RepoOfWorktree } from '../../sidebar-list/row-types'
import { getWorktreeHostIdentity } from '../../worktree/host-qualified-identity'
import type { Worktree } from '../../worktree/types'

/** Collapse key and section key of the sidebar's Unread group; persisted with upstream's collapsedGroups. */
export const FORK_UNREAD_GROUP_KEY = 'fork-unread'

export function isForkUnreadGroupKey(key: string): boolean {
  return key === FORK_UNREAD_GROUP_KEY
}

export type UnreadWorktreeSplit<T> = {
  /** The input array itself when nothing is unread, so memoized consumers keep their identity. */
  read: T[]
  unread: T[]
}

const NO_UNREAD: never[] = []

/** Orca's own `isUnread` flag decides membership; reading a workspace clears it upstream. */
export function splitUnreadWorktrees<T extends Pick<Worktree, 'isUnread'>>(
  worktrees: T[]
): UnreadWorktreeSplit<T> {
  if (!worktrees.some((worktree) => worktree.isUnread)) {
    return { read: worktrees, unread: NO_UNREAD }
  }
  const read: T[] = []
  const unread: T[] = []
  for (const worktree of worktrees) {
    ;(worktree.isUnread ? unread : read).push(worktree)
  }
  return { read, unread }
}

/** The Unread header and its cards, above every project and host section. Empty when nothing is unread. */
export function prependUnreadGroup(
  rows: HostSectionRow[],
  args: {
    unread: readonly Worktree[]
    /** Every listed workspace; host labels appear only when these span hosts. */
    listed: readonly Worktree[]
    repoOf: RepoOfWorktree
    collapsed: boolean
    label: string
    /** Omit when only row order matters: rows then carry no host label. */
    hostLabels?: { byId?: ReadonlyMap<string, string>; defaultHostId: ExecutionHostId }
  }
): HostSectionRow[] {
  const { unread } = args
  if (unread.length === 0) {
    return rows
  }
  const header: HostSectionRow = {
    type: 'header',
    key: FORK_UNREAD_GROUP_KEY,
    label: args.label,
    count: unread.length,
    icon: { kind: 'all' },
    worktreeIds: unread.map((worktree) => worktree.id)
  }
  if (args.collapsed) {
    return [header, ...rows]
  }
  const hostLabels =
    args.hostLabels &&
    getMixedWorktreeHostContextLabels(
      args.listed,
      [],
      args.repoOf,
      args.hostLabels.byId,
      args.hostLabels.defaultHostId
    )
  const items = unread.map((worktree): HostSectionRow => {
    const identity = getWorktreeHostIdentity(worktree)
    return {
      type: 'item',
      rowKey: `${FORK_UNREAD_GROUP_KEY}:${identity}`,
      sectionKey: FORK_UNREAD_GROUP_KEY,
      worktree,
      repo: args.repoOf(worktree),
      depth: 0,
      groupDepth: 0,
      isLastLineageChild: false,
      lineageChildCount: 0,
      hostContextLabel: hostLabels?.get(identity),
      showProjectName: true
    }
  })
  return [header, ...items, ...rows]
}
