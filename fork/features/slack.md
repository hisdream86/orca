# Fork feature: Slack thread references (`fork(slack)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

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
  - **Card badge:** one Slack badge per card (icon, plus the count when there are several),
    followed on the same line by the latest thread's label, truncated (e.g. `#support-kr · 13:15`).
    - "Latest" is the thread with the newest message timestamp; threads whose identifier does not
      parse sort last, the most recently linked first.
    - Click, Enter or Space opens the thread list at once (no hover delay). It is the badge's only
      list: the badge has no hover list. Outside click and Esc close it. The badge and the list
      stop the card's own click, so opening them never selects or opens the workspace.
    - Each entry shows its label and opens like the hover row: the Slack app, else the https link.
      Right-click or `⋯`: Copy link, Edit label…, Unlink from workspace.
    - The card's height does not depend on how many threads are linked: there are no card rows.
    - The badge draws with the card's issue badges, so it needs the **Issue** card property, like
      other linked issues. It works the same for local and server workspaces.
  - Settings → Browser → **Slack workspaces**: host → team ID, and the
    **Show the latest Slack thread on workspace cards** switch (default on; off is badge and count
    only). The stored key and CLI command keep their old names (`showThreadsOnCards`,
    `slack-rows`) from when the switch controlled card rows.
- **CLI:**
  - `orca reference add <slack-url> [--label <text>]`
  - `orca reference label <slack-url> (--label <text> | --clear)`
  - `orca reference list` shows labels as a third column.
  - `orca reference slack-team list|set <host> <team-id>|remove <host>`
  - `orca reference slack-rows get|set <on|off>`: the latest-thread switch.
- **Data:** labels are stored with the workspace's linked items, like any reference. Team IDs live
  in `<userData>/fork-slack-team-ids.json`, beside Orca's settings rather than inside them.
  - The app reads that file on each open. The Settings UI and the CLI both write it, atomically.
  - The latest-thread switch lives in `<userData>/fork-slack-settings.json`
    (`{ "showThreadsOnCards": true }`). Main watches userData for it, so a CLI write updates open
    windows at once.

## Layout

All fork-only code lives in a `fork/slack/` directory per layer:

| Layer    | Directory                      | Contents                                                                                                                                  |
| -------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/slack/`       | URL parser and deep link, reference hooks, team-ID and card-settings file stores, IPC channels, API type, tests                           |
| main     | `src/main/fork/slack/`         | IPC handlers: open in the Slack app, get and set team IDs and card settings, settings file watch                                          |
| preload  | `src/preload/fork/slack/`      | The `slack` bridge on `window.orcaFork`, exposed by `fork/core` (upstream's `window.api` is untouched)                                    |
| renderer | `src/renderer/src/fork/slack/` | Card badge and its thread list, row menu, editor row, add form, context-menu item, settings group, own string catalog (`locales/en.json`) |
| cli      | `src/cli/fork/slack/`          | Specs, flag help, handlers wrapping upstream's `reference` group, `slack-team` and `slack-rows` commands                                  |

Fork UI strings live in `src/renderer/src/fork/slack/locales/en.json` and are read through
`useSlackText()`, not upstream's `t()`. Upstream's `en.json` and localization checks are therefore
untouched. To translate them, add `<lang>.json` beside `en.json` and register it in
`slack-text.ts`.

## Seams

The provider type, its import lines and the `window.orcaFork` exposer are shared `fork(core)`
seams, listed in [FORK.md](../../FORK.md#shared-fork-seams-forkcore).

`git grep -n "fork(slack)"` is the source of truth for this feature's seams. The table below is a
guide: what each seam does, and what to re-apply when a rebase conflicts on it. If a rebase
conflicts on a seam, keep upstream's change and re-apply the seam.

```sh
git grep -n "fork(slack)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                                       | What to re-apply                                                                                                                                      |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/workspace-attachments/workspace-attachment-normalization.ts`                            | Accept `isForkAttachmentProvider(provider)`. Treat fork providers as identifier-keyed (`identifierKeyed`, 3 places)                                   |
| `src/shared/workspace-attachments/workspace-attachments.ts`                                         | `workspaceAttachmentReferenceLabel`: return `forkReferenceLabel(item)` for fork providers                                                             |
| `src/shared/workspace-attachments/workspace-reference-identity.ts`                                  | `parseReferenceRoute`: call `parseForkReferenceRoute` first. `getProvenWorkspaceReferenceIdentity`: return `forkReferenceIdentity` for fork providers |
| `src/main/ipc/register-core-handlers/register-core-handlers.ts`                                     | Call `registerForkSlackHandlers()` in the eager block                                                                                                 |
| `src/cli/specs/index.ts`                                                                            | Use `...withForkSlackReferenceSpecs(REFERENCE_COMMAND_SPECS)`                                                                                         |
| `src/cli/references/reference-handler-group.ts`                                                     | Spread `...FORK_SLACK_REFERENCE_KEYS` into keys. Have `load` wrap `REFERENCE_HANDLERS` with `withForkSlackReferenceHandlers`                          |
| `src/cli/fork/core/fork-flag-help.ts`                                                               | Fork-only: `forkSlackFlagHelp(command, flag) ??` in the chain (the upstream seam is `fork(core)`)                                                     |
| `src/cli/discovery/root-help-text-primary.ts`                                                       | Add one `reference label` help line                                                                                                                   |
| `src/renderer/src/components/sidebar/workspace-card/metadata/WorktreeCardMetaBadges.tsx`            | Compute `issueItems` from `withoutSlackReferences(referenceItems)`                                                                                    |
| `src/renderer/src/components/sidebar/workspace-card/details/worktree-card-details-items.tsx`        | In `renderWorktreeCardIndicators`, render `<SlackReferenceBadge workspace items>` before `<WorktreeCardMetaBadges>`                                   |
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
| `mobile/src/host-screen/workspace-actions/workspace-details-sheet.tsx`                              | Import `FORK_ATTACHMENT_PROVIDER_LABELS` from `fork/core`; spread it last into `PROVIDER_LABELS`                                                      |

If upstream adds a provider switch that TypeScript flags as non-exhaustive, extend it the same way:
treat `isForkAttachmentProvider(provider)` as an identifier-keyed task, like Linear or Jira.

## Tests

```sh
pnpm test src/shared/fork/slack src/renderer/src/fork/slack
pnpm fixtures:shot 'fork/slack/SlackReferenceBadge' --theme both   # badge, open list, row menu in a real card
```
