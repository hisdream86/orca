import {
  isRepoHiddenFromProjects,
  withoutHiddenFilterRepoIds,
  type HiddenProjects
} from '../../project/catalog/hidden-projects'
import type { Repo } from '../../repository/repo-types'
import type { WorktreeGroupBy } from '../../sidebar-list/row-types'
import type { Worktree } from '../../worktree/types'
import { isFolderRootWorkspace } from './folder-root-workspace'

/** Keeps the header of a folder project whose rows are all gone once its root is hidden. */
export function withFolderRootProjectHeaders(
  placeholderRepoIds: Set<string>,
  args: {
    hideDefaultBranchWorkspace: boolean
    groupBy: WorktreeGroupBy
    /** The host-visible repos, as passed to getEmptyProjectPlaceholderRepoIds. */
    repos: readonly Repo[]
    worktreesByRepo: Readonly<Record<string, readonly Worktree[] | undefined>>
    visibleWorktrees: readonly Worktree[]
    filterRepoIds: readonly string[]
    hiddenProjects: HiddenProjects
  }
): Set<string> {
  if (!args.hideDefaultBranchWorkspace || args.groupBy !== 'repo') {
    return placeholderRepoIds
  }
  const listedFilterIds = withoutHiddenFilterRepoIds(args.filterRepoIds, args.hiddenProjects)
  const filterSet = listedFilterIds.length > 0 ? new Set(listedFilterIds) : null
  let visibleRepoIds: Set<string> | undefined
  let result = placeholderRepoIds
  for (const repo of args.repos) {
    if (
      placeholderRepoIds.has(repo.id) ||
      (filterSet && !filterSet.has(repo.id)) ||
      isRepoHiddenFromProjects(repo) ||
      !args.worktreesByRepo[repo.id]?.some(
        (worktree) => !worktree.isArchived && isFolderRootWorkspace(worktree, repo)
      )
    ) {
      continue
    }
    visibleRepoIds ??= new Set(args.visibleWorktrees.map((worktree) => worktree.repoId))
    if (!visibleRepoIds.has(repo.id)) {
      if (result === placeholderRepoIds) {
        result = new Set(placeholderRepoIds)
      }
      result.add(repo.id)
    }
  }
  return result
}
