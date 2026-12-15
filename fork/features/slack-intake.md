# Fork feature: Slack intake (`fork(slack-intake)`)

General rules, sync and build are in [FORK.md](../../FORK.md). It builds on the Slack thread
references of [slack.md](slack.md).

## What it adds

Orcastra watches Slack threads where the owner is @mentioned and turns each one into Orca work,
inside the Orca runtime. It therefore runs in the desktop app, in an Electron `orca serve` and in a
headless orcad `orca serve` alike.

- **Detect (no AI):** every 60 s the runtime calls Slack `search.messages` for `<@OWNER>` with the
  owner's user token (xoxp).
  - Window: from a 10-minute overlap before the newest handled message (the watermark), never older
    than the max age (24 h). The first start begins from now.
  - A ledger of handled `<channel>/<ts>` keys makes the overlap safe; oldest first; at most 5
    hand-offs per tick.
  - A failed hand-off stops the tick, so the watermark never passes it; it is retried next tick and
    recorded as skipped after 5 failed attempts, so one broken mention cannot wedge the queue.
  - The owner's own messages, bot messages and excluded users (default `U01U66ZPHFG`, GitHub
    notifications) are passed over silently.
  - The thread is read with `conversations.replies`.
- **Classify (no AI):** a GitHub PR URL in the mention or the thread root is a PR review; anything
  else is a question.
- **Related work first:** a workspace that already links this Slack thread, or else the same PR,
  gets the new mention.
  - It is pasted into a running agent at its composer; otherwise an agent is launched there with the
    full prompt.
  - The thread is linked if it was missing.
- **Otherwise a new workspace**, owner-owned, top level, never under a bot, on the runtime the
  poller runs on:
  - PR review: in the one project whose git remote is the PR repository (saved remote identity
    first, then `git remote -v`), named `review <repo>#<n>`, linking the PR and the thread.
  - Question: in the project mapped to the channel, else the default project, else skipped with the
    reason recorded. Named `#<channel> · <summary>`, linking the thread.
  - The thread link's label is `#<channel> · <short summary>`.
  - Setup follows the project's own policy, as an unattended create (like an orchestration
    worker's): `resolveUnattendedSetupLaunch` runs orca.yaml setup when the project runs setup by
    default and the shared hook is already approved (or the setup is a local-only script). A policy
    of "ask", or an unapproved orca.yaml, skips it, since nobody is there to answer.
  - Setup runs in its own terminal (`awaitTerminalProvisioning`, `observeSetupCompletion`). The
    agent is launched only after setup reports its exit status, as a normal create's agent waits for
    setup. A setup still running after 30 minutes starts the agent anyway, so one slow setup cannot
    stall the poller.
  - When setup fails, the workspace is kept and the agent still starts. The mention's status
    records how setup went (`setup` on the outcome, also in its detail): finished, failed with its
    exit code, skipped and why, or failed to start.
  - The agent (default `claude`) starts with the thread text and a read-only brief: no posting to
    Slack or GitHub, no commits, no calls to real environments. It stays open for the owner.
- **Safety:** never posts or reacts in Slack. The token is sealed with the host's secret store
  (`fork-slack-intake-token.json`, mode 0600), refused when the host cannot seal, and never logged or
  returned. Slack 429s back off for `Retry-After`. One poller per profile: the process holding
  `fork-slack-intake.lock` polls, the others stay idle.
- **Settings and status:**
  - Settings → Automations → **Slack intake**: on/off, token, interval and max age, default project
    and channel → project map, agent and excluded users, then status with the last poll, last error
    and recent mentions (what was done, with an Open thread link).
  - The group edits the host picked in the Settings host picker (badge "On <host>"): it calls the
    same `forkSlackIntake.*` runtime RPC as the CLI with `callRuntimeRpc(target, …)`, so a paired
    server's settings, token and poller are its own. A host whose runtime lacks the methods
    (`method_not_found`, not an Orcastra build) shows a note and no controls. Hidden in the web
    client.
  - CLI, against the runtime it targets (local, or a paired server with `--environment`):

    ```sh
    printf %s "$SLACK_USER_TOKEN" | orca slack-intake token set   # verifies with auth.test, fills the owner id
    orca slack-intake set --default-project api --interval 60 --max-age 24
    orca slack-intake map '#eng-api' api
    orca slack-intake enable
    orca slack-intake status
    orca slack-intake poll
    ```

- **Data**, all in the profile's userData: `fork-slack-intake-settings.json` (no secrets),
  `fork-slack-intake-state.json` (watermark, ledger, recent outcomes),
  `fork-slack-intake-token.json` (sealed), `fork-slack-intake.lock`.

## Layout

| Layer    | Directory                             | Contents                                                                                                       |
| -------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/slack-intake/`       | Settings, state, poller tick, classification and prompts, project matching, hand-off over a port, files, tests |
| main     | `src/main/fork/slack-intake/`         | Slack Web API client, sealed token store, runtime adapter, service loop and lock, control, RPC methods         |
| renderer | `src/renderer/src/fork/slack-intake/` | Settings group, host RPC client, host scope context, search entry, own string catalog (`locales/en.json`)      |
| cli      | `src/cli/fork/slack-intake/`          | Specs, flag help, handlers and handler group for `orca slack-intake`                                           |

The hand-off talks to the runtime only through `SlackIntakeWorkspacePort`
(`slack-intake-handoff.ts`); `slack-intake-runtime-port.ts` adapts `OrcaRuntimeService` to it
(`findWorkspaceReferences`, `createManagedWorktree`, `waitForSetupTerminalCompletion`,
`resolveUnattendedSetupLaunch`, `launchAgentTerminal`,
`deliverTerminalAgentLaunchPrompt`, `updateManagedWorktreeMeta`/`updateFolderWorkspace`). When
upstream renames one of those, only the adapter changes.

## Seams

`git grep -n "fork(slack-intake)"` is the source of truth. If a rebase conflicts on a seam, keep
upstream's change and re-apply the seam.

```sh
git grep -n "fork(slack-intake)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                             | What to re-apply                                                                                                                      |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/core-desktop/desktop-core-deferred-maintenance.ts`                              | Call `scheduleForkSlackIntakeStart(runtime, providerMaintenanceReady, isQuitting)` (desktop and Electron serve)                       |
| `src/main/orcad/host-runtime/orcad-runtime-attachments.ts`                                | End of `startOrcadManagedRuntimeReleases`: import and call `startForkSlackIntake(runtime)` (orcad serve and the desktop backend host) |
| `src/main/orcad/host-runtime/orcad-schedulers.ts`                                         | `\|\| forkSlackIntakeKeepsHostBusy()` in `orcadSchedulersKeepHostBusy`, so idle exit waits while polling                              |
| `src/main/runtime/rpc/methods/rpc-method-registry.ts`                                     | Spread `...FORK_SLACK_INTAKE_METHODS` into `SERVICE_RPC_METHODS`                                                                      |
| `src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts`                                  | A `group(['forkSlackIntake.'], …)` loading `FORK_SLACK_INTAKE_METHODS`                                                                |
| `src/main/runtime/rpc/dispatch/rpc-params-type-parity.ts`                                 | Add `\| ForkSlackIntakeUncataloguedRpcMethod` to `UncataloguedMethod`                                                                 |
| `src/main/runtime/rpc/callers/teammate-method-classes.json`                               | The five `forkSlackIntake.*` names under `refused` (JSON has no comments; teammates may never call them)                              |
| `src/shared/rpc-contract/rpc-params-catalog.generated.ts`                                 | Generated: on conflict take upstream's, then run `pnpm run generate:rpc-params-catalog`                                               |
| `src/cli/specs/index.ts`                                                                  | Append `...FORK_SLACK_INTAKE_SPECS`                                                                                                   |
| `src/cli/dispatch/handler-group-manifest.ts`                                              | Add `FORK_SLACK_INTAKE_HANDLER_GROUP` to `HANDLER_GROUPS`                                                                             |
| `src/cli/discovery/command-scoped-flag-help.ts`                                           | `forkSlackIntakeFlagHelp(command, flag) ??` in the fork chain                                                                         |
| `src/cli/discovery/root-help-text-primary.ts`                                             | One `slack-intake` help line                                                                                                          |
| `src/renderer/src/components/settings/automations/AutomationsSettingsPane.tsx`            | Render `<SlackIntakeSettingsGroup />` after the last group                                                                            |
| `src/renderer/src/components/settings/automations/automations-settings-search.ts`         | Add `getSlackIntakeSearchEntry()` to the entries                                                                                      |
| `src/renderer/src/components/settings/page/settings-setup-workflow-section-renderers.tsx` | Wrap `<AutomationsSettingsPane …>` in `<SlackIntakeHostScopeProvider value={model.settingsHostScope}>`                                |

## Tests

```sh
pnpm test src/shared/fork/slack-intake/slack-intake.test.ts
pnpm test src/renderer/src/fork/slack-intake/SlackIntakeSettingsGroup.test.tsx
```

They cover the poller window, watermark, dedup ledger, per-tick cap, stop-at-failure and give-up,
exclusions and max age; classification; project matching; the related-workspace lookup and
creation through a mocked port; the setup order (agent after setup, also when setup fails); and
that the Settings group reads and writes only the picked host's runtime.
The census tests that the RPC and CLI seams must keep passing are
`teammate-rules.test.ts`, `lazy-rpc-method-registry.test.ts` and
`handler-group-manifest.test.ts`, plus `generate-rpc-params-catalog.mjs --check`.
