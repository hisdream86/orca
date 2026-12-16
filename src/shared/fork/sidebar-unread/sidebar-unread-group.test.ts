import { describe, expect, it } from 'vitest'
import type { Repo } from '../../repository/repo-types'
import type { HostSectionRow } from '../../sidebar-list/hosts/host-section-rows'
import { planSidebarRows } from '../../sidebar-list/sidebar-row-plan'
import type { WorktreeLineage } from '../../worktree/lineage-types'
import type { Worktree } from '../../worktree/types'
import { cloneDefaultWorkspaceStatuses } from '../../workspace/status/workspace-statuses'
import {
  FORK_UNREAD_GROUP_KEY,
  prependUnreadGroup,
  splitUnreadWorktrees
} from './sidebar-unread-group'

const repo = (id: string): Repo => ({
  id,
  path: `/src/${id}`,
  displayName: id,
  badgeColor: '#000000',
  addedAt: 0
})
const worktree = (id: string, repoId: string, extra: Partial<Worktree> = {}): Worktree => ({
  id,
  instanceId: `${id}-instance`,
  repoId,
  path: `/wt/${id}`,
  branch: `refs/heads/${id}`,
  head: 'abc',
  isBare: false,
  isMainWorktree: false,
  linkedIssue: null,
  linkedPR: null,
  linkedLinearIssue: null,
  isArchived: false,
  comment: '',
  isUnread: false,
  isPinned: false,
  displayName: id,
  sortOrder: 0,
  lastActivityAt: 0,
  ...extra
})
const lineageUnder = (child: Worktree, parent: Worktree): WorktreeLineage => ({
  worktreeId: child.id,
  worktreeInstanceId: child.instanceId ?? '',
  parentWorktreeId: parent.id,
  parentWorktreeInstanceId: parent.instanceId ?? '',
  origin: 'cli',
  capture: { source: 'explicit-cli-flag', confidence: 'explicit' },
  createdAt: 0
})

const REPOS = [repo('orcastra'), repo('tasks')]
const HOST_LABELS = new Map([['runtime:pod', 'pod']])

/** The sidebar as the window builds it: unread rows withheld from the planner, then the group on top. */
function sidebar(
  rows: Worktree[],
  options: { collapsed?: boolean; lineage?: [Worktree, Worktree][] } = {}
): HostSectionRow[] {
  const split = splitUnreadWorktrees(rows)
  const repoMap = new Map(REPOS.map((entry) => [entry.id, entry]))
  const lineageById = Object.fromEntries(
    (options.lineage ?? []).map(([child, parent]) => [child.id, lineageUnder(child, parent)])
  )
  const planned = planSidebarRows({
    groupBy: 'repo',
    sortBy: 'smart',
    worktrees: split.read,
    repoMap,
    repos: REPOS,
    prGroupOf: () => 'in-progress',
    workspaceStatuses: cloneDefaultWorkspaceStatuses(),
    projectOrderBy: 'manual',
    lineageById,
    worktreeMap: new Map(rows.map((row) => [row.id, row])),
    nestLineage: true,
    projectGroups: [],
    placeholderRepoIds: new Set(),
    importedWorktreesByRepo: new Map(),
    newExternalWorktreesInboxByRepo: new Map(),
    pendingCreations: [],
    folderWorkspaces: [],
    hostLabelById: HOST_LABELS,
    defaultHostId: 'local',
    pinnedDisplayPolicy: 'single-location',
    filterRepoIds: []
  }).render(new Set())
  return prependUnreadGroup(planned, {
    unread: split.unread,
    listed: rows,
    repoOf: (row) => repoMap.get(row.repoId),
    collapsed: options.collapsed ?? false,
    label: 'Unread',
    hostLabels: { byId: HOST_LABELS, defaultHostId: 'local' }
  })
}

function outline(rows: HostSectionRow[]): string[] {
  return rows.flatMap((row) => {
    if (row.type === 'header') {
      return [`header ${row.key === FORK_UNREAD_GROUP_KEY ? `Unread ${row.count}` : row.repo?.id}`]
    }
    if (row.type === 'item') {
      const tags = [
        row.showProjectName ? `project=${row.repo?.id}` : '',
        // The local label names this OS, so only the remote one is asserted.
        row.worktree.hostId ? `host=${row.hostContextLabel}` : ''
      ].filter(Boolean)
      return [
        `${'  '.repeat(row.depth)}item ${row.worktree.id}${tags.length ? ` (${tags.join(' ')})` : ''}`
      ]
    }
    return []
  })
}

describe('the sidebar Unread group', () => {
  const fix = worktree('fix-login', 'orcastra', { isUnread: true })
  const docs = worktree('docs', 'orcastra')
  const triage = worktree('triage', 'tasks', { isUnread: true, hostId: 'runtime:pod' })
  const followUp = worktree('follow-up', 'tasks', { hostId: 'runtime:pod' })

  it('lists every unread workspace across projects and hosts once, above the projects', () => {
    expect(outline(sidebar([fix, docs, triage, followUp]))).toEqual([
      'header Unread 2',
      'item fix-login (project=orcastra)',
      'item triage (project=tasks host=pod)',
      'header orcastra',
      'item docs',
      'header tasks',
      'item follow-up (host=pod)'
    ])
  })

  it('moves a workspace back to its project once it is read, and hides the empty group', () => {
    const read = [{ ...fix, isUnread: false }, docs, { ...triage, isUnread: false }, followUp]
    expect(outline(sidebar(read))).toEqual([
      'header orcastra',
      'item fix-login',
      'item docs',
      'header tasks',
      'item triage (host=pod)',
      'item follow-up (host=pod)'
    ])
  })

  it('keeps the header and count but no cards while collapsed', () => {
    expect(outline(sidebar([fix, docs, triage, followUp], { collapsed: true }))).toEqual([
      'header Unread 2',
      'header orcastra',
      'item docs',
      'header tasks',
      'item follow-up (host=pod)'
    ])
  })

  it('keeps the read children of an unread parent in their project', () => {
    const child = worktree('fix-login-tests', 'orcastra')
    expect(outline(sidebar([fix, child, docs], { lineage: [[child, fix]] }))).toEqual([
      'header Unread 1',
      'item fix-login (project=orcastra)',
      'header orcastra',
      'item fix-login-tests',
      'item docs'
    ])
  })
})
