import { describe, expect, it } from 'vitest'
import { NO_HIDDEN_PROJECTS } from '../../project/catalog/hidden-projects'
import type { Repo } from '../../repository/repo-types'
import { getEmptyProjectPlaceholderRepoIds } from '../../sidebar-list/catalog/empty-project-placeholder-repos'
import type { HostSectionRow } from '../../sidebar-list/hosts/host-section-rows'
import { planSidebarRows } from '../../sidebar-list/sidebar-row-plan'
import type { Worktree } from '../../worktree/types'
import {
  getWorkspaceRowKindFacts,
  isDefaultBranchWorkspace
} from '../../worktree/visibility/workspace-kinds'
import { cloneDefaultWorkspaceStatuses } from '../../workspace/status/workspace-statuses'
import {
  filterWorkspaceRows,
  NO_WORKSPACE_ROW_FILTERS,
  type WorkspaceRowFactReader
} from '../../workspace-view/workspace-row-filters'
import { withFolderRootProjectHeaders } from './folder-root-project-headers'

const repo = (id: string, kind?: 'folder'): Repo => ({
  id,
  path: `/src/${id}`,
  displayName: id,
  badgeColor: '#000000',
  addedAt: 0,
  ...(kind ? { kind } : {})
})
const worktree = (id: string, repoId: string, extra: Partial<Worktree> = {}): Worktree => ({
  id,
  repoId,
  path: `/wt/${id}`,
  branch: '',
  head: '',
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

const NOTES = repo('notes', 'folder')
const SCRATCH = repo('scratch', 'folder')
const APP = repo('app')
const REPOS = [NOTES, SCRATCH, APP]
const repoMap = new Map(REPOS.map((entry) => [entry.id, entry]))

const notesRoot = worktree('notes-root', 'notes', { isMainWorktree: true })
const notesTask = worktree('notes-root::task', 'notes')
const scratchRoot = worktree('scratch-root', 'scratch', { isMainWorktree: true })
const appMain = worktree('app-main', 'app', { isMainWorktree: true, branch: 'refs/heads/main' })
const appFix = worktree('app-fix', 'app', { branch: 'refs/heads/fix' })
const ROWS = [notesRoot, notesTask, scratchRoot, appMain, appFix]

const facts: WorkspaceRowFactReader<Worktree> = {
  isArchived: (row) => row.isArchived,
  isInHiddenProject: () => false,
  isProjectHidden: () => false,
  isFolderWorkspace: () => false,
  repoId: (row) => row.repoId,
  hostId: () => 'local',
  isOtherClient: () => false,
  isDefaultBranch: (row) => isDefaultBranchWorkspace(row, repoMap.get(row.repoId)),
  isAutomationCreated: () => false,
  isCliCreated: () => false,
  isDetachedHead: () => false,
  isMainWorktree: (row) => row.isMainWorktree,
  isSleeping: () => false
}

/** The Projects list the window draws, with "Hide default branch" on or off. */
function sidebar(rows: Worktree[], hideDefaultBranchWorkspace: boolean): string[] {
  const filters = { ...NO_WORKSPACE_ROW_FILTERS, hideDefaultBranchWorkspace }
  const visible = filterWorkspaceRows(rows, filters, facts)
  const worktreesByRepo = Object.fromEntries(
    REPOS.map((entry) => [entry.id, rows.filter((row) => row.repoId === entry.id)])
  )
  const placeholderArgs = {
    groupBy: 'repo' as const,
    repos: REPOS,
    worktreesByRepo,
    visibleWorktrees: visible,
    filterRepoIds: [],
    hiddenProjects: NO_HIDDEN_PROJECTS
  }
  const placeholderRepoIds = withFolderRootProjectHeaders(
    getEmptyProjectPlaceholderRepoIds(placeholderArgs),
    { ...placeholderArgs, hideDefaultBranchWorkspace }
  )
  const planned: HostSectionRow[] = planSidebarRows({
    groupBy: 'repo',
    sortBy: 'smart',
    worktrees: visible,
    repoMap,
    repos: REPOS,
    prGroupOf: () => 'in-progress',
    workspaceStatuses: cloneDefaultWorkspaceStatuses(),
    projectOrderBy: 'manual',
    lineageById: {},
    worktreeMap: new Map(rows.map((row) => [row.id, row])),
    nestLineage: true,
    projectGroups: [],
    placeholderRepoIds,
    importedWorktreesByRepo: new Map(),
    newExternalWorktreesInboxByRepo: new Map(),
    pendingCreations: [],
    folderWorkspaces: [],
    hostLabelById: new Map(),
    defaultHostId: 'local',
    pinnedDisplayPolicy: 'single-location',
    filterRepoIds: []
  }).render(new Set())
  return planned.flatMap((row) => {
    if (row.type === 'header') {
      return [`header ${row.repo?.id}`]
    }
    return row.type === 'item' ? [`item ${row.worktree.id}`] : []
  })
}

describe('Hide default branch on folder projects', () => {
  it('hides only the folder root, keeps its empty project header, and leaves git as it was', () => {
    expect(sidebar(ROWS, false)).toEqual([
      'header notes',
      'item notes-root',
      'item notes-root::task',
      'header scratch',
      'item scratch-root',
      'header app',
      'item app-main',
      'item app-fix'
    ])
    // The empty header sorts after projects with rows, as upstream places every empty project.
    expect(sidebar(ROWS, true)).toEqual([
      'header notes',
      'item notes-root::task',
      'header app',
      'item app-fix',
      'header scratch'
    ])
    // A git project whose only row is its main checkout still leaves the list, as upstream does.
    expect(sidebar([appMain], true)).not.toContain('header app')
  })

  it('stamps the folder root for phones but not a provisioned VM root or a blank git main', () => {
    expect(getWorkspaceRowKindFacts(notesRoot, NOTES).defaultBranch).toBe(true)
    expect(getWorkspaceRowKindFacts(notesTask, NOTES).defaultBranch).toBe(false)
    const provisioned = { ...notesRoot, ephemeralVmCheckoutMode: 'provisioned-root' as const }
    expect(getWorkspaceRowKindFacts(provisioned, NOTES).defaultBranch).toBe(false)
    expect(getWorkspaceRowKindFacts({ ...appMain, branch: '' }, APP).defaultBranch).toBe(false)
    expect(getWorkspaceRowKindFacts(appMain, APP).defaultBranch).toBe(true)
  })
})
