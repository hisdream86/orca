# Fork feature: Orcastra branding (`fork(branding)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

The fork ships as its own app, **Orcastra**, so it runs next to the official Orca on one Mac with
no `--user-data-dir` flag, and the official updater can never replace it.

| Area                   | Official Orca                        | Orcastra                                                                |
| ---------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| App bundle             | `Orca.app`, `Contents/MacOS/Orca`    | `Orcastra.app`, `Contents/MacOS/Orcastra`                               |
| Bundle id / AppUserMod | `com.stablyai.orca`                  | `com.hisdream86.orcastra`                                               |
| userData (packaged)    | `~/Library/Application Support/orca` | `~/Library/Application Support/orcastra` (`--user-data-dir` still wins) |
| Single-instance lock   | in its userData                      | in its own userData, so the two never block each other                  |
| Updates                | electron-updater, stablyai/orca      | Off: no `app-update.yml`, no checks, downloads, nudges or release lists |
| CLI on PATH (macOS)    | `/usr/local/bin/orca`                | `/usr/local/bin/orcastra`                                               |
| URL scheme             | `orca://`                            | `orcastra://`                                                           |
| dmg artifact           | `orca-macos-<arch>.dmg`              | `orcastra-macos-<arch>.dmg`                                             |

The icon is unchanged for now.

### Decisions

- **Updates.** `ForkUpdaterSetup` replaces upstream's `UpdaterSetup` in `updater-service.ts`. It
  reports like an unpackaged build: "Check for Updates" answers "not available", background checks,
  nudges and automatic downloads never start, and the pinned-release list is empty.
  `getAutoUpdater()` throws, so a path the subclass misses fails closed instead of reaching the
  official feed. The bundle also has no `app-update.yml` (`publish: null`).
- **CLI name.** "Install CLI in PATH" creates `orcastra` on macOS. The bundled launcher stays
  `Contents/Resources/bin/orca`, so inside Orcastra's own terminals `orca` still means Orcastra
  (that directory is first on their PATH, and agent prompts and skills say `orca`).
  - `orcastra` typed in an **official Orca** terminal drops that terminal's `ORCA_*` session env
    and talks to Orcastra's default profile, instead of handing off to the official CLI.
  - `orca` (the official command) typed in an **Orcastra** terminal hands off to Orcastra's CLI,
    which is upstream's "the session's CLI wins" rule.
  - Linux and Windows keep upstream's command names (`orca-ide`, `orca.exe`); this fork is only
    built for macOS so far.
- **URL scheme.** Orcastra registers only `orcastra://` (Info.plist on macOS, the registry on
  Windows). Incoming `orcastra://…` links are rewritten to `orca://…` before upstream's parsers
  see them, so every link kind keeps working with the new scheme.
  - Links Orcastra **generates** (pairing codes, bot and skill shares, plugin install links) still
    read `orca://`. Clicked, they open the official Orca when it is installed; pasted into
    Orcastra they work.
- **Keychain.** Electron names the safeStorage Keychain item after package.json `name`, which stays
  `orca`, so Orcastra uses the same `orca Safe Storage` key as the official app. That is
  deliberate: a copied profile and the shared `~/.orca` credential files still decrypt. macOS asks
  once whether Orcastra may use that key.
- **App name.** `app.setName('Orcastra')` runs after ready only (upstream's identity seam); the
  pre-ready name, and so the Keychain item and Electron's default paths, is untouched.

### What is separate and what is shared

Separate because it lives under userData: settings and workspaces, the runtime metadata the CLI
reads, the terminal daemon and its `daemon-host/` copy, sockets, shell integration (the
`shell-wrappers/` ZDOTDIR wrappers; nothing is written to the user's rc files), logs (inside the
app), Chromium storage, chat scratch, and the single-instance lock.

Shared on purpose, safe as is:

- **`~/.orca/`**: agent-hook scripts, keybindings, bots, integration credentials, Claude theme
  sync. Upstream designs this per user, shared by every profile (`--user-data-dir` profiles
  already share it).
  - Hook scripts route each event by the terminal's own env (`ORCA_AGENT_HOOK_ENDPOINT`,
    `ORCA_PANE_KEY`), so agents in each app report to that app.
  - Both apps rewrite the scripts at startup. They match while the fork sits on the official
    app's release; a version gap means each start rewrites them, which is harmless.
- **Agent hook entries** in `~/.claude/settings.json`, `~/.codex/…` and so on point at those
  same `~/.orca/agent-hooks/*.sh` scripts.
- **Ports.** The runtime WebSocket prefers `6768` and falls back up a ladder when it is taken; all
  other listeners use ephemeral ports. Whichever app starts second gets the next free port.
- **`~/Library/Application Support/orca/bundle-coordination/`**: update-install parks, keyed by
  the bundle path's hash, so the two never share a record (and Orcastra never installs updates).

## Use your existing fork profile

The owner's current fork profile is `~/Library/Application Support/orca-slack`. Orcastra does not
read it. To start Orcastra with that data, quit every Orcastra and fork instance first, then copy
it once:

```sh
SRC="$HOME/Library/Application Support/orca-slack"
DST="$HOME/Library/Application Support/orcastra"
[ -e "$DST" ] && mv "$DST" "$DST.bak.$(date +%s)"   # keep anything Orcastra already created
ditto "$SRC" "$DST"
```

Secrets decrypt with the shared `orca Safe Storage` key, so nothing needs re-entering. Or keep
using it in place with `open -n dist/mac-arm64/Orcastra.app --args --user-data-dir="$SRC"`.

## Layout

| Layer  | Path                                                 | Contents                                                                   |
| ------ | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| shared | `src/shared/fork/branding/branding.ts`               | Name, app id, userData folder, CLI name, URL scheme, `toUpstreamOrcaUrl()` |
| main   | `src/main/fork/branding/fork-branding-startup.ts`    | Pins userData to `orcastra`; rewrites `orcastra://` in argv and `open-url` |
| main   | `src/main/fork/branding/fork-updater-setup.ts`       | `ForkUpdaterSetup`: the disabled updater                                   |
| build  | `config/fork/branding/electron-builder-branding.cjs` | appId, productName, protocol, `publish: null`, dmg name                    |

`electron-builder-branding.cjs` repeats the constants of `branding.ts` (a `.cjs` build file cannot
import TypeScript); change both together.

## Seams

```sh
git grep -n "fork(branding)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**' ':!config/fork/**'
```

| Upstream file                                                 | What to re-apply                                                                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `config/electron-builder.config.cjs`                          | Last line: `module.exports = require('./fork/branding/electron-builder-branding.cjs')(module.exports)`                            |
| `resources/darwin/bin/orca`                                   | `ELECTRON="$CONTENTS/MacOS/Orcastra"`; the `orcastra` block before `SESSION_CLI=` that unsets `ORCA_*` from another app's session |
| `src/main/startup/main-process-preflight.ts`                  | Call `applyForkBrandingStartup(isDev)` right after `configureDevUserDataPath(isDev)`                                              |
| `src/main/startup/profile-startup/single-instance-lock.ts`    | `second-instance`: pass `argv.map(toUpstreamOrcaUrl)`                                                                             |
| `src/main/startup/profile-startup/dev-instance-identity.ts`   | `BASE_APP_NAME = FORK_APP_NAME`, `BASE_APP_USER_MODEL_ID = FORK_APP_ID`                                                           |
| `src/main/startup/open-routing/orca-protocol-registration.ts` | Windows registration uses `FORK_URL_SCHEME` instead of `'orca'` (2 places)                                                        |
| `src/main/updater/updater-service.ts`                         | `const updater: UpdaterSetup = new ForkUpdaterSetup()`; `UpdaterSetup` becomes a type import                                      |
| `src/cli/runtime/profile/metadata.ts`                         | `getPlatformUserDataPath`: `FORK_USER_DATA_DIR_NAME` instead of `'orca'` (3 platforms)                                            |
| `src/main/cli/installation/cli-install-constants.ts`          | `DEFAULT_MAC_COMMAND_PATH` uses `FORK_CLI_COMMAND_NAME`                                                                           |
| `src/main/cli/installation/cli-install-location.ts`           | `commandName`: `FORK_CLI_COMMAND_NAME` on macOS                                                                                   |

`src/main/index.ts` and `main-process-preflight.ts` sit at the 300-line lint cap. Keep their seams
to a call or an import; put logic in `fork-branding-startup.ts`.

If upstream adds a public entry point to `UpdaterSetup` that can reach the network (a new kind of
check or download), override it in `ForkUpdaterSetup` too.

## Not covered yet

- Linux and Windows CLI command names, and the Windows uninstaller's profile paths.
- Links Orcastra generates still use `orca://` (see above).
- Nested helper apps (`Orca Agents.app`, `Orca Menu Bar.app`, `Orca Computer Use.app`) keep
  upstream's names and bundle ids.
- `src/main/observability/logs-directory.ts` falls back to `~/Library/Application Support/Orca/logs`
  for Node hosts started without an app environment.
- UI copy still says "Orca".

## Tests

```sh
pnpm test src/shared/fork/branding
```
