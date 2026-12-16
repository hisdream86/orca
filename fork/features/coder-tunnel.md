# Fork feature: Coder tunnel (`fork(coder-tunnel)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

A saved remote Orca server can be opened **through Coder**: while the desktop app runs, Orcastra
keeps `coder port-forward <workspace> --tcp <local>:<remote>` running itself, so the server at
`ws://127.0.0.1:<local>` is reachable without a script, a LaunchAgent or any other login-time
persistence. Nothing outlives the app.

- **Setting, per saved environment:** Coder workspace (`name` or `owner/name`), remote port
  (default 6768) and local port. Two environments cannot share a local port.
  - Settings -> Remote Orcastra Servers -> **Open through Coder** (below the Servers list): one
    row per saved server with Set up / Edit, Retry now and Remove.
  - CLI: `orca coder-tunnel set|clear|status` (below).
- **Supervisor** (desktop app only; one per environment with the setting):
  - Before it starts coder it checks `127.0.0.1:<local>`. An existing listener (a manual
    `coder port-forward`, another app) is **reused**; nothing is started while it listens, and it
    is re-checked every 15 s (and whenever the server becomes unreachable). Once it goes away,
    Orcastra starts its own.
  - Runs `coder port-forward <workspace> --tcp <local>:<remote> --disable-autostart` as a child
    process. It is connected once the local port accepts connections.
  - When coder exits it is restarted with backoff: 1 s, doubling to 60 s; reset after 30 s up.
  - Error states retry every 30 s, so fixing them outside Orcastra is enough:
    - **coder not logged in:** coder's output says so (`coder login <url>` fixes it).
    - **workspace stopped:** `--disable-autostart` means a stopped workspace is never started
      behind the owner's back; after a failed run `coder list -o json` tells stopped, starting
      (agent not connected yet, retried every 5 s) or not found apart.
    - **coder CLI not found:** spawn failed with ENOENT. The app's PATH also gets
      `/usr/local/bin`, `/opt/homebrew/bin`, `~/.local/bin` and `~/bin` for coder.
  - **Stale tunnel:** when the environment's status turns unreachable for 20 s while our coder
    still listens, coder is killed and restarted.
  - Stopped on app quit (`will-quit`) and when the setting is cleared or the environment removed.
- **Before connecting:** each status probe of an environment with the setting waits (up to 20 s)
  for its tunnel. A tunnel that is not up answers the probe itself with `runtime_unavailable` and a
  reason such as "Coder tunnel: workspace kevin-orca is stopped ...", which shows as the
  environment's problem.
- **State next to the environment:** a "Coder: connected / reconnecting / workspace stopped /
  coder not logged in / ..." label beside the server's name in the Servers list (its tooltip has the last error), and the
  state, a hint, the last error and the next retry in the server's row under Open through Coder.
- **Sign-in forward** (pod browser-callback sign-ins): two tools in the workspace sign in through a
  loopback callback. They listen on `127.0.0.1:<port>` in the pod, print a link, and the browser
  that opens it is sent back to that port:
  - `claude` signing in to an HTTP MCP server (`/mcp`): a random port, redirect to
    `http://localhost:<port>/callback`.
  - `tsh login --auth=okta_saml_connector` (Teleport SSO; the pod's `tsh-login` pins
    `--bind-addr=127.0.0.1:50088`): it prints `http://127.0.0.1:<port>/...` and Okta redirects back
    to `127.0.0.1:<port>/callback`, so no paste step (`tsh-login-paste`) is needed.

  While the tunnel runs, Orcastra forwards each such port to the same port here, so opening the
  link on this computer just works.
  - **One watch per workspace:** a single long-lived `coder ssh <ws> --disable-autostart -- sh -c
    '...'` runs a small loop on the pod that reads `ss -ltnpH` every 2 s and prints a line only
    when those listeners change (and every ~30 s as a heartbeat). No new ssh per poll. It is
    restarted with backoff (2 s doubling to 60 s), and also when it is silent for 75 s. Its stdin
    stays open; closing it (stop, quit, or the app dying) ends the pod loop at once.
  - **Which ports:** listeners on a loopback address (127.0.0.0/8, ::1), port 1024 or above, whose
    owning process is named exactly `claude` or `tsh` (`SIGN_IN_PROCESS_NAMES`, a deliberately
    small allowlist; add a name there to cover another tool). On the owner's pod the Orcastra
    server's claude sessions (`--output-format stream-json`) hold no listening port; only an
    interactive claude signing in did, a few seconds per sign-in, and `tsh` listens only while
    `tsh login` waits for its callback. So no further filtering is done. An allowed listener that
    is not a callback would only be reachable from this computer's loopback, like the tunnel
    itself.
  - **Per port:** `coder port-forward <ws> --tcp P:P --disable-autostart`, killed when the pod port
    closes. A port already listening here (another app, or a manual forwarder) is skipped and
    logged, and re-checked on each report; coder losing the bind race counts the same. Other exits
    retry every 5 s while the pod port stays open. The tunnels' own local and remote ports are never
    forwarded.
  - **When:** starts once the workspace's tunnel is up (connected or reusing), keeps running through
    restarts, and stops with every port-forward when the tunnel is blocked (stopped workspace, not
    logged in, no coder) or stopped, its setting is cleared, or the app quits.
  - **Logs** (`[coder-tunnel] sign-in forward:` in the main log) carry port numbers and states only. coder's
    output is never logged, and the sign-in link never passes through Orcastra.
  - **Status:** the chip reads e.g. "Coder: connected" followed by "sign-in forward: 50088" while a port is
    open; the server's row under Open through Coder and `orca coder-tunnel status` show the same.

- **Headless serve never does this:** the supervisor starts only when
  `desktop-core-composition` runs outside serve mode; the probe gate answers "go ahead" when no
  supervisor runs.
- **Data**, in the profile's userData: `fork-coder-tunnel-settings.json` (the setting, keyed by
  environment id) and `fork-coder-tunnel-status.json` (written by the app on each change, for
  `orca coder-tunnel status`). The app watches the settings file, so CLI changes apply live.

```sh
orca coder-tunnel set <server> --workspace <coder-workspace> --local-port <port> [--remote-port 6768]
orca coder-tunnel clear <server>
orca coder-tunnel status
```

`<server>` is a saved environment's id or name (`orca environment list`). These are local
commands, like `orca environment add`: they edit this computer's profile.

## Owner setup (after the next build)

The owner's saved environment **coder-pod** points at `ws://127.0.0.1:16768`, served today by a
manual `coder port-forward kevin-orca --tcp 16768:6768`. Once a build with this feature runs:

```sh
orcastra coder-tunnel set coder-pod --workspace kevin-orca --local-port 16768   # remote 6768 is the default
orcastra coder-tunnel status
```

or Settings -> Remote Orcastra Servers -> Open through Coder -> coder-pod -> Set up: workspace
`kevin-orca`, remote port 6768, local port 16768. While a manual port-forward still holds 16768,
the state reads "connected (existing tunnel)"; stop it and Orcastra starts its own within 15 s.
No script or LaunchAgent is needed.

MCP and Teleport sign-ins from the pod also need nothing more: the old
`scripts/mcp-login-forward.sh` can be stopped once this build runs. While both run they race for
each claude port; whichever binds first serves it and Orcastra marks the port "in use on this
computer", so sign-ins still work.

## Layout

| Layer    | Directory                             | Contents                                                                                                  |
| -------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/coder-tunnel/`       | Settings, status types, coder output parsing, supervisor and policy, sign-in forward (`sign-in-*`), tests |
| main     | `src/main/fork/coder-tunnel/`         | coder child process, service, probe gate, IPC, start; service test                                        |
| preload  | `src/preload/fork/coder-tunnel/`      | The `coderTunnel` bridge on `window.orcaFork` (exposed by `fork/core`)                                    |
| renderer | `src/renderer/src/fork/coder-tunnel/` | Server row chip, Open through Coder section, status store, `locales/en.json`                              |
| cli      | `src/cli/fork/coder-tunnel/`          | Specs, flag help, handlers and handler group for `orca coder-tunnel`                                      |

The supervisor (`coder-tunnel-supervisor.ts`) reaches coder, the port and the clock only through
`CoderTunnelDeps` (`coder-tunnel-policy.ts`); `coder-tunnel-process.ts` is the real implementation.
`SignInForwarder` (`sign-in-forwarder.ts`, one per workspace, owned by the service) uses the same
`spawn` and `isListening`; the pod script and `ss` parsing are in `sign-in-forward-ports.ts`.

## Seams

`git grep -n "fork(coder-tunnel)"` is the source of truth. If a rebase conflicts on a seam, keep
upstream's change and re-apply the seam.

```sh
git grep -n "fork(coder-tunnel)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                                   | What to re-apply                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/core-desktop/desktop-core-composition.ts`                                             | Inside `if (!native.isServeMode())`: call `startForkCoderTunnel()` (desktop only)                                                                                                                                  |
| `src/main/ipc/runtime-environments/status/runtime-environment-status-owner.ts`                  | In the status probe, after the `ssh-tunnel` block: `await ensureForkCoderTunnel(environment.id, signal)`; a non-null result is returned as `runtimeHostStatusFailure(code, message)`, then the `isCurrent()` check |
| `src/main/ipc/register-core-handlers/register-core-handlers.ts`                                 | Call `registerForkCoderTunnelHandlers()` in the eager block                                                                                                                                                        |
| `src/renderer/src/components/settings/runtime-environments/catalog/RuntimeEnvironmentsPane.tsx` | Import and render `<ForkCoderTunnelSection environments={environments} />` after the Servers list                                                                                                                  |
| `src/renderer/src/components/settings/host-rows/ServerListRow.tsx`                              | Import and render `<ForkCoderTunnelChip environmentId={sectionId} />` after `{chips}` in the inline-status row (renders nothing for rows without a tunnel)                                                         |
| `src/cli/specs/index.ts`                                                                        | Append `...FORK_CODER_TUNNEL_SPECS`                                                                                                                                                                                |
| `src/cli/dispatch/handler-group-manifest.ts`                                                    | Add `FORK_CODER_TUNNEL_HANDLER_GROUP` to `HANDLER_GROUPS`                                                                                                                                                          |
| `src/cli/discovery/command-scoped-flag-help.ts`                                                 | `forkCoderTunnelFlagHelp(command, flag) ??` in the fork chain                                                                                                                                                      |
| `src/cli/discovery/root-help-text-primary.ts`                                                   | One `coder-tunnel` help line under Environments                                                                                                                                                                    |

Fork-core files (never conflict): `src/shared/fork/core/orca-fork-api.ts` (the `coderTunnel` key) and
`src/preload/fork/core/expose-orca-fork-api.ts` (the bridge).

## Tests

```sh
pnpm test src/shared/fork/coder-tunnel src/main/fork/coder-tunnel
```

The coder process is mocked: restart and backoff, reuse of an existing listener, stop on quit,
not logged in, workspace stopped or starting, coder missing, stale tunnel restart, settings
changes, and the probe gate's answers. For the sign-in forward: which `ss` listeners count (claude and tsh only),
forward and close, skip a port in use here (and the tunnel's ports), bind race and retry, a port
closing mid-check, watch restart and silence, stop, and that coder output never reaches the log.

## Check in a built app

- With the manual port-forward running: coder-pod shows "Coder: connected (existing tunnel)" and
  connects.
- Stop the manual port-forward: within 15 s Orcastra starts `coder port-forward kevin-orca --tcp
  16768:6768 --disable-autostart` (visible in `ps`), the label reads "Coder: connected" and
  coder-pod reconnects.
- `kill` that coder process: the label shows reconnecting, coder is back within a few seconds.
- Quit Orcastra: no `coder port-forward` is left running.
- `coder logout`, then relaunch: "Coder: coder not logged in" with the last error; `coder login`
  brings it back within 30 s.
- Stopping the workspace shows "workspace stopped" and never starts it.
- `orcastra coder-tunnel status` reflects the same state; `orca serve` starts no coder.
- In the pod, `claude` -> `/mcp` -> sign in (or `tsh-login`): within ~2 s `ps` shows
  `coder port-forward kevin-orca --tcp <port>:<port> --disable-autostart`, the chip shows "sign-in
  forward: <port>", and opening the printed link on this computer completes the sign-in. When the
  tool closes the port, the forward stops. Quit: no `coder ssh` or port-forward is left here, and no
  `orcastra-signin-ports` loop is left in the pod.
