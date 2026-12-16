import { isFolderRepo } from '../../repository/repo-kind'
import type { Repo } from '../../repository/repo-types'
import type { Worktree } from '../../worktree/types'

export type FolderRootFields = Pick<Worktree, 'isMainWorktree' | 'ephemeralVmCheckoutMode'>

/** A folder project's own root row; "Hide default branch" hides it as it hides a git main checkout. */
export function isFolderRootWorkspace(
  worktree: FolderRootFields,
  repo: Pick<Repo, 'kind'> | undefined
): boolean {
  return (
    worktree.isMainWorktree &&
    worktree.ephemeralVmCheckoutMode !== 'provisioned-root' &&
    repo !== undefined &&
    isFolderRepo(repo)
  )
}
