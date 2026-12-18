# Fork feature: idle workspace colors (`fork(workspace-idle)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

Each sidebar workspace row is tinted by how long ago **the owner** last gave input in that
workspace:

| Age of the owner's last input | Color            | Tint alpha |
| ----------------------------- | ---------------- | ---------- |
| under 1 day                   | green `#3fb950`  | 10%        |
| 1 to 3 days                   | yellow `#d29922` | 12%        |
| 3 to 7 days                   | orange `#f0883e` | 15%        |
| 7 days or more                | red `#f85149`    | 18%        |

- **Style:** a 3px bar on the card's left edge and a light background tint of the same color.
  The tint is a background image, so hover and selection washes still show under it.
- **Other status colors are untouched:** the running spinner, Failed and Needs-you pills, unread
  dots and bold unread titles keep their own colors and draw above the tint.
- **Age text:** the row already shows a time (last activity) at the right of the title, and a
  second one would crowd it. The age goes in the card's tooltip instead: "Your last input: 2d", or
  "No input from you yet; created: 9d" (localized short units, so `2일`, `35분` in Korean).

### What counts as input

Input counts only when the owner gave it:

- **Terminal typing from the owner's window or phone.**
  - This computer's window typing into its own local terminals (the `pty:write` IPC), when the bytes
    are `driving` input that types something. Terminal replies, focus reports and mouse/hover
    reports do not count.
  - A window or phone sending a host input over the runtime (`terminal.send`, the terminal input
    streams, the Claude agent view, prompts typed to a running agent). It counts when it arrives
    as `driving` input from source `desktop` or `mobile`.
- **Chat messages:** `agentSession.send` accepted from a person: the owner's window, phone or
  paired desktop.

These never count:

- Agent or terminal output.
- Agents' and bots' `orca` CLI calls, such as `orca terminal send` (source `programmatic`),
  including the CLI over a device's pairing.
- Orchestration mail and dispatches (input kind `orchestration`).
- Startup commands and prompts, for example Taskcatcher starting an agent (input kind `launch`).
- Plugins, clients that send no client identity (source `legacy`), and teammates the owner shared
  a bot with (their terminals live under `person:` keys and their chat calls carry a `bot-share`
  scope).
- Opening a workspace on the phone without typing.

### Where it is recorded

Input is recorded where it arrives, on the runtime that owns the workspace. Then the Mac, the
iPhone and the server all read one value:

- **Server workspaces:** the server's runtime (`orca serve` on the server) records them, whether
  the input came from the Mac or the iPhone.
- **Local workspaces:** the desktop app's own runtime records them, including direct-SSH
  workspaces, whose terminals it runs.
- Each runtime keeps the stamps in `<userData>/fork-workspace-idle-state.json`.
  - Stamps live in memory and are written about 2 s after a change and on quit, with a temp file and
    rename.
  - A write merges with the file first and stamps only rise, so two processes on one profile never
    move a stamp back.
  - The file holds at most 5000 workspaces; the oldest stamps go first.
- **To clients:** clients read the stamps with the runtime RPC `forkWorkspaceIdle.list`.
  - It returns, per worktree id on that host, `inputAt` (last owner input) and `baselineAt`
    (creation time).
  - The sidebar polls every host it shows rows for every 30 s, as a background call that never
    wakes a sleeping host, so input from the phone shows on the Mac within about 30 s.
  - The method is refused to teammates.

### Workspaces with no input yet, and existing workspaces

- A workspace with no recorded input ages from its **creation time**: the host's `createdAt` for
  the workspace (or its CLI provenance time, or a folder workspace's `createdAt`). So a
  bot-created workspace nobody touched turns red after 7 days.
- When the host has no creation time (worktrees Orca discovered rather than made, and some legacy
  rows), it ages from when this feature first saw it, recorded once in the same state file.
- **After the upgrade,** existing workspaces start the same way: from creation time until the
  owner's first input.
  - Orca already stamps `lastTerminalUseAt` on the owning host. It is not used, because it also
    counts agents' CLI writes, orchestration mail and merely opening a workspace on the phone, so
    bot workspaces would look fresh.
  - The cost is that, right after the upgrade, older workspaces the owner used recently show orange
    or red until the owner types in them once.
- A host whose runtime lacks the method (upstream Orca, or a server not yet updated) answers
  `method_not_found`, and its rows get no color.

### Settings

Settings → Appearance → **Idle workspace colors**:

- On/off switch (default on).
- The three thresholds in days (default 1, 3, 7; positive and increasing, decimals allowed), with
  Save and Reset.

They are display settings of this computer, stored in `<userData>/fork-workspace-idle-settings.json`
through the preload bridge (`window.orcaFork.workspaceIdle`). The web client shows the defaults.
There is no CLI for them.

### Limits

- **iPhone:** the iPhone app's own workspace list is not colored. Its input still counts, because
  the server records it.
- **Delay:** a color changes within one poll (30 s) of the input, not instantly.
- **Pop-out dashboard:** typing in its terminal preview does not count.

## Layout

| Layer    | Directory                               | Contents                                                                                       |
| -------- | --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/workspace-idle/`       | Settings and their file, buckets, recorder (state file), RPC name and snapshot shape, tests    |
| main     | `src/main/fork/workspace-idle/`         | Which input counts, seam entry points, the process's recorder, RPC method, settings IPC, tests |
| preload  | `src/preload/fork/workspace-idle/`      | `window.orcaFork.workspaceIdle` bridge                                                         |
| renderer | `src/renderer/src/fork/workspace-idle/` | Card hook and CSS, host snapshot polling, settings client and group, search entry, strings     |

## Seams

`git grep -n "fork(workspace-idle)"` is the source of truth. If a rebase conflicts on a seam, keep
upstream's change and re-apply the seam.

Each entry point in `workspace-idle-input-seams.ts` runs its whole body inside `safely()`: the
seams sit in upstream's input paths, so a failed stamp must never fail a keystroke, a send or an
upstream test whose runtime stub lacks a method the seam calls.

```sh
git grep -n "fork(workspace-idle)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                                                  | What to re-apply                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/ipc/pty/ipc/write-input.ts`                                                                          | In `noteRendererPtyInput`: `noteForkWindowTerminalInput(runtime, args.id, args.inputKind, args.data)`                                                                     |
| `src/main/runtime/terminal/input/terminal-plugin-hooked-input.ts`                                              | First line of `sendTerminal`: `noteForkTerminalSend(...)`; of `sendTerminalAgentPrompt`: `noteForkAgentPromptSend(...)`, both with `this.handles.get(handle)?.worktreeId` |
| `src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-send-compatibility.ts` | After `host.send`: `noteForkChatSend(context, host, params.envelope.sessionId, result)`                                                                                   |
| `src/main/ipc/register-core-handlers/register-core-handlers.ts`                                                | Call `registerForkWorkspaceIdleHandlers()`                                                                                                                                |
| `src/main/runtime/rpc/methods/rpc-method-registry.ts`                                                          | Spread `...FORK_WORKSPACE_IDLE_METHODS` into `SERVICE_RPC_METHODS`                                                                                                        |
| `src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts`                                                       | A `group(['forkWorkspaceIdle.'], …)` loading `FORK_WORKSPACE_IDLE_METHODS`                                                                                                |
| `src/main/runtime/rpc/callers/teammate-method-classes.json`                                                    | `forkWorkspaceIdle.list` under `refused` (JSON has no comments)                                                                                                           |
| `src/shared/rpc-contract/rpc-params-catalog.generated.ts`                                                      | Generated: on conflict take upstream's, then run `pnpm run generate:rpc-params-catalog`                                                                                   |
| `src/renderer/src/components/sidebar/workspace-card/surface/worktree-card-surface.tsx`                         | `const forkIdle = useWorkspaceIdleSurface(worktree)`, then `{...forkIdle}` on the card body after `style`                                                                 |
| `src/renderer/src/components/settings/appearance/AppearancePane.tsx`                                           | Render `<WorkspaceIdleSettingsGroup />` before the App icon group                                                                                                         |
| `src/renderer/src/components/settings/appearance/appearance-search.ts`                                         | Add `getWorkspaceIdleSearchEntry()` to `getAppearancePaneSearchEntries`                                                                                                   |

The card CSS keys on upstream's `data-worktree-card-surface` attribute and draws the bar with
`::after`, because the reveal highlight owns `::before`. If upstream renames the attribute or takes
`::after`, update `workspace-idle.css`.

## Tests

```sh
pnpm test src/shared/fork/workspace-idle/workspace-idle.test.ts
pnpm test src/main/fork/workspace-idle/workspace-idle.test.ts
pnpm fixtures:shot fork/workspace-idle/WorkspaceIdleCards:buckets --theme both
```

- **Shared:** bucket boundaries (inclusive at 1, 3 and 7 days, custom thresholds, a host clock
  ahead), and what a row ages from (input, else the host baseline, else the client's creation
  time). Settings validation. The recorder: stamps survive a restart and only rise, two writers on
  one profile merge, a workspace with no creation time keeps its first-seen time, and a damaged
  file is replaced.
- **Main:** runs on a real test runtime.
  - `runtime.sendTerminal` from `desktop` and `mobile` counts.
  - These do not count: `programmatic` (agent and bot CLI), `legacy`, `orchestration`,
    `query-reply`, focus and mouse reports, and launch prompts. The window path counts typed keys
    and not launch or orchestration writes.
  - Chat sends count from the window, the phone and a paired desktop. They do not count from the
    CLI, the CLI over a pairing, a plugin, a teammate, an unknown caller, or a refused send.
  - `forkWorkspaceIdle.list` goes through the real RPC dispatcher to the snapshot a client
    normalizes and buckets: green after input, red for an untouched 9-day-old workspace.
- **Fixture:** sidebar cards in all four buckets, with a running agent, an unread result, a failed
  agent and a selected row, in both themes.
- **Census tests** that the RPC seams must keep passing: `teammate-rules.test.ts`,
  `lazy-rpc-method-registry.test.ts`, plus `generate-rpc-params-catalog.mjs --check`.
