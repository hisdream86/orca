# Fork feature: Unread in the sidebar (`fork(sidebar-unread)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

Upstream marks an unread workspace only by a bold title, which is easy to miss. This feature adds
two signals, both keyed on Orca's own `worktree.isUnread` flag (set by `orca worktree set --unread`,
by an agent finishing, or by Mark as unread; cleared by upstream when the workspace is opened or
focused). There is no new read rule.

- **Blue dot** (8px, upstream's `--unread` token with a soft ring: blue-500 light, blue-400 dark)
  before the title of every unread workspace card. The bold title stays.
- **Unread group** at the very top of the Projects list, above every project and host section:
  - A blue dot, "Unread" and the count N. It hides when N is 0.
  - It lists every unread workspace in the list, across projects and hosts (local, SSH, paired
    servers and pods). The rows are the normal cards (dot, idle color, badges, click, context
    menu), each with its project's name after the title, and a host label when the list spans
    hosts.
  - While unread, a workspace is shown only here, not also in its project. Once read it leaves the
    group and is shown in its project as usual. Read children of an unread parent stay in the
    project as top-level rows.
  - It folds like Pinned (click the header, or the chevron). The fold is stored in upstream's
    persisted `collapsedGroups` under the key `fork-unread`, so it survives restarts. Changing
    Group by clears it, as it clears every fold.
  - It respects the sidebar's filters and host scope: it lists only workspaces the list would show.
  - Next/Previous workspace and the arrow keys walk the rendered rows, so they pass through the
    group in order. The unmounted-list shortcut order applies the same group.

Not covered:

- The phone (mobile) sidebar, and the dark `ORCA_SIDEBAR_INPUTS=main` desktop path
  (`use-main-list-model.ts`), which is off in shipped builds. Both show upstream's list.
- Reveal of an unread workspace while the group is folded does not unfold the group.
- Dragging a row inside the group follows upstream's drag rules for its section key; the group has
  no manual order of its own.

## Layout

| Layer    | Directory                               | Contents                                                                                |
| -------- | --------------------------------------- | --------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/sidebar-unread/`       | Group key, split of a list into read and unread, the header and card rows; planner test |
| renderer | `src/renderer/src/fork/sidebar-unread/` | Row hook, header parts, title dot class and CSS, project name, shortcut order, fixture  |

## Seams

`git grep -n "fork(sidebar-unread)"` is the source of truth. If a rebase conflicts on a seam, keep
upstream's change and re-apply the seam.

```sh
git grep -n "fork(sidebar-unread)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                                  | What to re-apply                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/components/sidebar/worktree-list/listing/use-section-rows.ts`                | `import * as forkUnread`; plan `worktrees: forkUnread.withoutUnread(worktrees)`; `forkUnread.useRows(sectionRows, ...)` returned as `sectionRows`    |
| `src/renderer/src/components/sidebar/worktree-list/listing/rendered-sidebar-worktree-order.ts` | Exported `computeRenderedSidebarRows` wraps the upstream body (renamed `computeUpstreamRenderedSidebarRows`) with `withSidebarUnreadGroup`           |
| `src/renderer/src/components/sidebar/worktree-list/rows/SectionHeader.tsx`                     | `const forkUnread = getSidebarUnreadHeaderParts(row, label)`; its `glyph` before the Pinned check; `{forkUnread?.title ?? label}` in the title div   |
| `src/renderer/src/components/sidebar/worktree-list/rows/header-visuals.ts`                     | `isForkUnreadGroupKey(row.key)` in `canCollapseSectionHeader`                                                                                        |
| `src/renderer/src/components/sidebar/workspace-card/template/card-identity-parts.tsx`          | In `CardTitle`: `sidebarUnreadTitleClassName(...)` in the title `className`; the returned title wrapped in `withSidebarUnreadProjectName(card, ...)` |

The dot is drawn by `::before` on the title span, keyed on upstream's
`data-worktree-title-inline-rename=""` attribute (absent while renaming). If upstream renames that
attribute, update `sidebar-unread.css`. `use-section-rows.ts` and `SectionHeader.tsx` sit near
their `max-lines` limits, so keep those seams to the lines above.

## Tests

```sh
pnpm test src/shared/fork/sidebar-unread src/renderer/src/fork/sidebar-unread
pnpm fixtures:shot fork/sidebar-unread/SidebarUnread --theme both
```

- **Shared (real row planner):** the group lists unread workspaces from two projects and a remote
  host once, above the projects, with project names and the remote host label, and the projects
  leave them out; marking them read moves them back and hides the group; a folded group keeps
  its header and count; a read child of an unread parent stays in its project.
- **Renderer:** the real workspace card draws the dot only on the unread title (v1 and v2 card
  styles); the group header can fold and the fold is written to the persisted `collapsedGroups`;
  Next/Previous workspace steps through the group's rows and into the projects.
- **Fixture:** the Projects list (`WorktreeList`) with two unread workspaces in two projects,
  open and folded, in both themes.
