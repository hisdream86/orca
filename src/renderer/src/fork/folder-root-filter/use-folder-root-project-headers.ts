import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { withFolderRootProjectHeaders } from '../../../../shared/fork/folder-root-filter/folder-root-project-headers'

type HeaderArgs = Omit<
  Parameters<typeof withFolderRootProjectHeaders>[1],
  'hideDefaultBranchWorkspace'
>

/** Adds the folder projects that "Hide default branch" would otherwise drop from the list. */
export function useFolderRootProjectHeaders(
  placeholderRepoIds: Set<string>,
  args: HeaderArgs
): Set<string> {
  const hideDefaultBranchWorkspace = useAppStoreKey('hideDefaultBranchWorkspace')
  const { groupBy, repos, worktreesByRepo, visibleWorktrees, filterRepoIds, hiddenProjects } = args
  return useMemo(
    () =>
      withFolderRootProjectHeaders(placeholderRepoIds, {
        hideDefaultBranchWorkspace,
        groupBy,
        repos,
        worktreesByRepo,
        visibleWorktrees,
        filterRepoIds,
        hiddenProjects
      }),
    [
      placeholderRepoIds,
      hideDefaultBranchWorkspace,
      groupBy,
      repos,
      worktreesByRepo,
      visibleWorktrees,
      filterRepoIds,
      hiddenProjects
    ]
  )
}
