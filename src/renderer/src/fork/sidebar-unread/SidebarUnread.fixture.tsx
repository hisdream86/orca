// The Projects list with unread workspaces: the dot on their titles and the Unread group on top.
import { useRef } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { stubBots } from '@/component-fixtures/fixture-bots'
import WorktreeList from '@/components/sidebar/worktree-list/listing/WorktreeList'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { FORK_UNREAD_GROUP_KEY } from '../../../../shared/fork/sidebar-unread/sidebar-unread-group'

const MINUTE = 60_000
const now = Date.now()

const repo = (id: string, displayName: string, badgeColor: string): Repo => ({
  id,
  path: `/src/${id}`,
  displayName,
  badgeColor,
  addedAt: 0
})
const ORCASTRA = repo('orcastra', 'orcastra', '#3b82f6')
const TASKS = repo('tasks', 'Tasks', '#a855f7')

function workspace(project: Repo, name: string, minutesAgo: number, isUnread = false): Worktree {
  return makeWorktree({
    id: `${project.id}::/${name}`,
    repoId: project.id,
    path: `/src/${project.id}/${name}`,
    branch: `refs/heads/${name}`,
    displayName: name,
    hostId: 'local',
    isUnread,
    lastActivityAt: now - minutesAgo * MINUTE
  })
}

const WORKTREES: Record<string, Worktree[]> = {
  [ORCASTRA.id]: [
    workspace(ORCASTRA, 'Server guard for default settings', 3, true),
    workspace(ORCASTRA, 'Sidebar idle colors', 40),
    workspace(ORCASTRA, 'Compact Slack links', 90)
  ],
  [TASKS.id]: [
    workspace(TASKS, 'Answer the login schedule question', 12),
    workspace(TASKS, 'Clean up deploy flags', 25, true),
    workspace(TASKS, 'Review follow-up fixes', 300)
  ]
}

function store(collapsed: boolean) {
  return {
    repos: [ORCASTRA, TASKS],
    worktreesByRepo: WORKTREES,
    groupBy: 'repo' as const,
    sortBy: 'recent' as const,
    collapsedGroups: new Set(collapsed ? [FORK_UNREAD_GROUP_KEY] : [])
  }
}

function ProjectWorkspaces(): React.JSX.Element {
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  return (
    <ConfirmationDialogProvider>
      <div
        data-sidebar-window=""
        className="flex flex-col overflow-hidden bg-worktree-sidebar text-worktree-sidebar-foreground"
        style={{ height: 420 }}
      >
        <WorktreeList visible scrollOffsetRef={scrollOffsetRef} scrollAnchorRef={scrollAnchorRef} />
      </div>
    </ConfirmationDialogProvider>
  )
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150))

/** Two unread workspaces from two projects, listed once in the Unread group with their project names. */
export const unreadGroup = defineFixture({
  width: 300,
  store: store(false),
  setup: () => stubBots([]),
  render: () => <ProjectWorkspaces />,
  interact: settle
})

/** The folded group keeps its count; the projects still leave the unread workspaces out. */
export const unreadGroupCollapsed = defineFixture({
  width: 300,
  store: store(true),
  setup: () => stubBots([]),
  render: () => <ProjectWorkspaces />,
  interact: settle
})
