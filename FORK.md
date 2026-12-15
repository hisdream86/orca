# Fork notes

This fork of [stablyai/orca](https://github.com/stablyai/orca) adds a few features on top of
upstream. Fork code lives in its own modules. Upstream files are touched only at small, marked
seams, so moving to each new upstream release tag mostly rebases cleanly (see
[Syncing with upstream](#syncing-with-upstream-release-tags-only)).

Find every seam with:

```sh
git grep -n "fork(slack)" -- src ':!src/*/fork/**' ':!src/renderer/src/fork/**'
```

## What the fork adds

### Slack thread references

Slack message or thread permalinks can be linked to a workspace, next to reviews and issues.

- **Parsing:** archive permalinks, reply links (`?thread_ts=`) and `app.slack.com/client/…/thread/…`
  links all resolve to one reference per thread.
  - The reference is stored as `provider: 'slack'`, `type: 'issue'`, `number: 0`,
    `identifier: '<CHANNEL>/<thread ts>'`.
  - No Slack API or token is used.
- **Labels:** each reference has an optional user label, stored in its `title`.
  - Cards and rows show the label instead of `C… · date` when one is set.
- **Open in the Slack app:** a Slack host can be mapped to its team ID (`acme.slack.com -> T…`, or
  the `E…` enterprise ID).
  - With a mapping, clicks open `slack://channel?team&id&message&thread_ts`, which lands on the
    thread pane.
  - Otherwise the https link opens in the system browser, and Slack's page hands off to the app.
- **Where to use it in the app:**
  - Workspace context menu → **Add Slack Thread…**: paste a URL, with an optional label.
  - Details dialog: rename or unlink a thread.
  - Card hover row menu: Copy link, Edit label…, Unlink.
  - Settings → Browser → **Slack workspaces**: host → team ID.
- **CLI:**
  - `orca reference add <slack-url> [--label <text>]`
  - `orca reference label <slack-url> (--label <text> | --clear)`
  - `orca reference list` shows labels as a third column.
  - `orca reference slack-team list|set <host> <team-id>|remove <host>`
- **Data:** labels are stored with the workspace's linked items, like any reference. Team IDs live
  in `<userData>/fork-slack-team-ids.json`, beside Orca's settings rather than inside them.
  - The app reads that file on each open. The Settings UI and the CLI both write it, atomically.

## Layout

All fork-only code lives in a `fork/slack/` directory per layer:

| Layer    | Directory                      | Contents                                                                                                              |
| -------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/slack/`       | URL parser and deep link, provider type, reference hooks, team-ID file store, IPC channels, API type, tests           |
| main     | `src/main/fork/slack/`         | IPC handlers: open in the Slack app, get and set team IDs                                                             |
| preload  | `src/preload/fork/slack/`      | Exposes `window.orcaFork` (upstream's `window.api` and `PreloadApi` are untouched)                                    |
| renderer | `src/renderer/src/fork/slack/` | Card badge, row menu, editor row, add form, context-menu item, settings group, own string catalog (`locales/en.json`) |
| cli      | `src/cli/fork/slack/`          | Specs, flag help, handlers wrapping upstream's `reference` group, `slack-team` commands                               |

Fork UI strings live in `src/renderer/src/fork/slack/locales/en.json` and are read through
`useSlackText()`, not upstream's `t()`. Upstream's `en.json` and localization checks are therefore
untouched. To translate them, add `<lang>.json` beside `en.json` and register it in
`slack-text.ts`.

## Seams (upstream files the fork edits)

Each seam is marked `// fork(slack)` (or `{/* fork(slack) */}` in JSX). If a rebase conflicts on one,
take upstream's side and re-apply the change described here.

| Upstream file                                                                                       | What to re-apply                                                                                                                                      |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/worktree/types.ts`                                                                      | Import `ForkAttachmentProvider`, then add `\| ForkAttachmentProvider` to `WorkspaceAttachment['provider']`                                            |
| `src/shared/workspace-attachments/workspace-attachment-normalization.ts`                            | Accept `isForkAttachmentProvider(provider)`. Treat fork providers as identifier-keyed (`identifierKeyed`, 3 places)                                   |
| `src/shared/workspace-attachments/workspace-attachments.ts`                                         | `workspaceAttachmentReferenceLabel`: return `forkReferenceLabel(item)` for fork providers                                                             |
| `src/shared/workspace-attachments/workspace-reference-identity.ts`                                  | `parseReferenceRoute`: call `parseForkReferenceRoute` first. `getProvenWorkspaceReferenceIdentity`: return `forkReferenceIdentity` for fork providers |
| `src/main/ipc/register-core-handlers/register-core-handlers.ts`                                     | Call `registerForkSlackHandlers()` in the eager block                                                                                                 |
| `src/preload/index.ts`                                                                              | Side-effect import `./fork/slack/expose-fork-slack-api`                                                                                               |
| `src/cli/specs/index.ts`                                                                            | Use `...withForkSlackReferenceSpecs(REFERENCE_COMMAND_SPECS)`                                                                                         |
| `src/cli/references/reference-handler-group.ts`                                                     | Spread `...FORK_SLACK_REFERENCE_KEYS` into keys. Have `load` wrap `REFERENCE_HANDLERS` with `withForkSlackReferenceHandlers`                          |
| `src/cli/discovery/command-scoped-flag-help.ts`                                                     | Return `forkSlackFlagHelp(command, flag) ?? …`                                                                                                        |
| `src/cli/discovery/root-help-text-primary.ts`                                                       | Add one `reference label` help line                                                                                                                   |
| `src/renderer/src/components/sidebar/workspace-card/metadata/WorktreeCardMetaBadges.tsx`            | Compute `issueItems` from `withoutSlackReferences(referenceItems)`. Render `<SlackReferenceBadge>` before the Jira stack                              |
| `src/renderer/src/components/sidebar/workspace-card/metadata/WorktreeLinkedItemsField.tsx`          | Render `<SlackThreadReferenceForm>` after the composer. Use `SlackLinkedItemRow` for Slack items                                                      |
| `src/renderer/src/components/sidebar/workspace-card/metadata/WorktreeMetaDialogDraft.tsx`           | Add an empty `focusField === 'slack'` branch in `onOpenAutoFocus`                                                                                     |
| `src/renderer/src/components/sidebar/workspace-card/metadata/worktree-attachment-editing.ts`        | Add `slack: 'Slack'` provider label. Turn Slack permalinks into references in `parseWorkspaceAttachmentInput`                                         |
| `src/renderer/src/components/sidebar/workspace-card/review/WorktreeCardLinkedItemsSection.tsx`      | Spread `{...slackRowActionsOverride(…)}` after the row's `actions` prop                                                                               |
| `src/renderer/src/components/sidebar/workspace-card/review/WorktreeCardReferenceRow.tsx`            | Add `Slack: SlackIcon` to `PROVIDER_MARKS`                                                                                                            |
| `src/renderer/src/components/sidebar/workspace-card/review/use-workspace-reference-link-actions.ts` | In `onOpenLink`, return early when `openSlackThreadLinkFromClick(…)` takes the click                                                                  |
| `src/renderer/src/components/sidebar/workspace-card/review/workspace-reference-details.ts`          | `workspaceReferenceReview`: return null for fork providers                                                                                            |
| `src/renderer/src/lib/workspace/search/worktrees/worktree-palette-evidence.ts`                      | Exclude fork providers from review evidence                                                                                                           |
| `src/renderer/src/components/sidebar/workspace-actions/context-menu/WorktreeContextMenuPopup.tsx`   | Add `<AddSlackThreadMenuItem>` after "Edit Details…"                                                                                                  |
| `src/renderer/src/components/settings/browser/BrowserPane.tsx`                                      | Render `<SlackTeamIdsSettingsGroup />` before the new-profile dialog                                                                                  |
| `src/renderer/src/components/settings/browser/browser-pane-search.ts`                               | Add `getSlackTeamIdsSearchEntry()` to the combined entries                                                                                            |

If upstream adds a provider switch that TypeScript flags as non-exhaustive, extend it the same way:
treat `isForkAttachmentProvider(provider)` as an identifier-keyed task, like Linear or Jira.

## Syncing with upstream (release tags only)

The fork follows upstream **only at release tags** (`vX.Y.Z`), never `upstream/main` HEAD.

- The fork's `main` always points exactly at the release tag it is based on. It carries no fork
  commits.
- Fork work lives on branches such as `feat/slack-thread-references`, rebased onto that tag. A PR
  into `main` then shows only the fork commits.

Release tags are **not on `upstream/main`**. A release is cut from `main` plus a few cherry-picked
fixes, so the tag commit sits on a side branch. Do not rebase onto `upstream/main` and do not
compare against it. Always use the tag.

```sh
TAG=v1.4.310                                    # the new release tag
git fetch upstream --tags
git push --force-with-lease origin "$TAG^{commit}":refs/heads/main   # fork main = the release, no fork commits
git fetch origin
git switch feat/slack-thread-references         # repeat for each fork branch
git rebase --onto "$TAG" origin/main@{1}        # move the fork commits from the old release to the new one
# On a conflict, open the file, keep upstream's change, re-apply the seam from the table above, then:
git add <file> && git rebase --continue
pnpm install --frozen-lockfile                  # the lockfile changes between releases
pnpm tc:node && pnpm tc:web && pnpm tc:cli
pnpm test src/shared/fork/slack/slack-thread-reference.test.ts
pnpm check:changed --base="$TAG" --maxWorkers=3 # never the default base or upstream/main
git push --force-with-lease origin feat/slack-thread-references
# then rebuild the app (below); its version reads <tag version>-local.<time>.<commit>
```

`origin/main@{1}` is the old release, read from the local reflog before `git fetch origin` moved
it. If that entry is gone, use the old tag (`git rebase --onto "$TAG" <old-tag>`). Keep each fork
branch to a few commits; squash them if a rebase gets noisy.

## Building the macOS arm64 app locally

```sh
ORCA_REUSE_MACOS_NATIVE_HELPERS=1 pnpm run build:desktop && pnpm run build:native && pnpm run ensure:electron-runtime
node --input-type=module -e "
import { getLocalBuildIdentity } from './config/scripts/desktop-distribution/macos/build-mac-local.mjs'
import { execFileSync } from 'node:child_process'
const id = getLocalBuildIdentity()
execFileSync('pnpm', ['exec','electron-builder','--config','config/electron-builder.config.cjs','--mac','--arm64'],
  { env: { ...process.env, ORCA_BUILD_COMMIT: id.commit, ORCA_LOCAL_BUILD_VERSION: id.version }, stdio: 'inherit' })"
```

The app lands in `dist/mac-arm64/Orca.app`. The run then fails at the x64 pass when the x64 native
npm variants are not installed; the arm64 output is already complete by then. Run it on its own
profile so it never touches the installed Orca:

```sh
open -n dist/mac-arm64/Orca.app --args --user-data-dir="$HOME/Library/Application Support/orca-slack"
```

To drive that profile's CLI, unset `ORCA_CLI_COMMAND` and `ORCA_CLI_HANDOFF`, set
`ORCA_USER_DATA_PATH` to that folder, and run `dist/mac-arm64/Orca.app/Contents/Resources/bin/orca`.
