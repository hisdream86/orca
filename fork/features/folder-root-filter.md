# Fork feature: Hide folder project roots (`fork(folder-root-filter)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

The sidebar filter "Hide default branch" (`hideDefaultBranchWorkspace`) hides each git project's
main checkout. Upstream leaves a folder project's (repo kind `folder`) own root row visible,
because a folder has no default branch. This feature makes the same toggle hide that root row too.
There is no new toggle and the label is unchanged.

- Only the folder project's root row is hidden. Its other workspaces stay listed.
- A provisioned VM root (`ephemeralVmCheckoutMode: 'provisioned-root'`) stays visible, as upstream
  keeps it for git.
- "Always show default branch" only exempts main rows from "Hide sleeping"; unchanged.
- Git projects are unchanged.
- The rule lives in `isDefaultBranchWorkspace`, so it applies to the desktop sidebar, the
  workspace board, notification mute for hidden rows, and the `defaultBranch` fact a host stamps
  for phones.
- **Empty folder projects keep their header.** When the root was a folder project's only row,
  upstream would drop the whole project from the Projects list (unless it is in a project group).
  With Group by Project, the header stays, empty, with upstream's other empty projects at the end
  of the list. It is not added when the project is filtered out by project or host, or is hidden.
  It is added whenever the toggle hides an unarchived root and nothing else of the project is
  listed, even if another filter (such as Hide sleeping) would also have hidden the root.

Not covered:

- The phone sidebar's empty-project headers, and the dark `ORCA_SIDEBAR_INPUTS=main` desktop path
  (`plan-sidebar-feed-rows.ts`). Both hide the root, but drop a project left with no rows.
- A child workspace recorded under the root in lineage pulls the root back in, as upstream does for
  a git main checkout.

## Layout

| Layer    | Directory                                   | Contents                                                |
| -------- | ------------------------------------------- | ------------------------------------------------------- |
| shared   | `src/shared/fork/folder-root-filter/`       | Folder-root predicate, empty-header rule, planner test  |
| renderer | `src/renderer/src/fork/folder-root-filter/` | Hook that adds the empty headers while the toggle is on |

## Seams

`git grep -n "fork(folder-root-filter)"` is the source of truth.

```sh
git grep -n "fork(folder-root-filter)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                                 | What to re-apply                                                                                                            |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/worktree/visibility/workspace-kinds.ts`                                           | Import `isFolderRootWorkspace`; `isDefaultBranchWorkspace` first returns true when `isFolderRootWorkspace(worktree, repo)`  |
| `src/renderer/src/components/sidebar/worktree-list/listing/use-empty-project-placeholders.ts` | Name upstream's `useMemo` result `placeholderRepoIds`, then return `useFolderRootProjectHeaders(placeholderRepoIds, {...})` |

## Tests

```sh
pnpm test src/shared/fork/folder-root-filter src/shared/worktree/visibility
```

- **Shared (real filter and row planner):** with the toggle off every row shows; on, the folder
  root goes, its child stays, a folder project whose only row was the root keeps its header, and
  git hides only its main checkout (a git project with only main still leaves the list). The
  phone fact marks the folder root, not a provisioned VM root or a blank offline git main.
