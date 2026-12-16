# Fork feature: Orcastra branding (`fork(branding)`)

General rules, sync and build are in [FORK.md](../../FORK.md).

## What it adds

The fork ships as its own app, **Orcastra**, so it runs next to the official Orca on one Mac with
no `--user-data-dir` flag, and the official updater can never replace it.

| Area                   | Official Orca                        | Orcastra                                                                 |
| ---------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| App bundle             | `Orca.app`, `Contents/MacOS/Orca`    | `Orcastra.app`, `Contents/MacOS/Orcastra`                                |
| Bundle id / AppUserMod | `com.stablyai.orca`                  | `com.hisdream86.orcastra`                                                |
| userData (packaged)    | `~/Library/Application Support/orca` | `~/Library/Application Support/orcastra` (`--user-data-dir` still wins)  |
| Single-instance lock   | in its userData                      | in its own userData, so the two never block each other                   |
| Updates                | electron-updater, stablyai/orca      | Off: no `app-update.yml`, no checks, downloads, nudges or release lists  |
| CLI on PATH (macOS)    | `/usr/local/bin/orca`                | `/usr/local/bin/orcastra`                                                |
| Linux server CLI, data | `orca-ide`, `~/.config/orca`         | `orcastra` (links to the tarball's `bin/orca-ide`), `~/.config/orcastra` |
| URL scheme             | `orca://`                            | `orcastra://`                                                            |
| dmg artifact           | `orca-macos-<arch>.dmg`              | `orcastra-macos-<arch>.dmg`                                              |
| App and Dock icon      | Black tile, white Orca mark          | "Ensemble O": Orca's fin and eye breaking out of an amber O, navy tile   |
| Menu bar icon          | Orca mark template                   | The same O-and-fin mark as a template                                    |
| UI copy                | "Orca"                               | "Orcastra" where it names this app; official services keep their names   |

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
  - **Linux server** (`orca-server-linux-<arch>.tar.gz`, built by the "Server-only Linux artifact"
    workflow): the tarball's launcher stays `bin/orca-ide`, and the install links it onto PATH as
    `orcastra`, as on macOS. Its profile is `~/.config/orcastra` (`$XDG_CONFIG_HOME/orcastra`),
    through the `getPlatformUserDataPath` seam, next to the official `~/.config/orca`.
  - Windows keeps upstream's `orca.exe`; the desktop app is only built for macOS so far.
- **URL scheme.** Orcastra registers only `orcastra://` (Info.plist on macOS, the registry on
  Windows). Incoming `orcastra://…` links are rewritten to `orca://…` before upstream's parsers
  see them, so every link kind keeps working with the new scheme.
  - Orcastra **builds** no `orca://` link that is meant to open this app. Every `orca://` string it
    builds is one of these, and stays `orca://` on purpose:
    - **Pairing codes** (`orca://pair?code=…`, `encodePairingOffer`). They are a credential payload,
      scanned or pasted, never clicked. The official **Orca Mobile** app, the official CLI and
      both desktops parse only `orca://pair`. `orcastra://pair` would break phone pairing.
    - **Internal handoffs** (`DeepLinkState.drainArguments`, the macOS sidecar handoff). These
      pass pending links to another Orcastra process as argv, which upstream's parsers read.
  - Bot "Open in Orca" posts, skill and bot share pages, connector "Open Orca" return trips and
    `https://orca.dev/plugins/…` pages are built by **Orca Cloud / orca.dev**, not by the app.
    They say `orca://`, so clicking one opens the official Orca when it is installed. Pasted into
    Orcastra ("From a link", the plugin link field), they work.
- **Keychain.** Electron names the safeStorage Keychain item after package.json `name`, which stays
  `orca`, so Orcastra uses the same `orca Safe Storage` key as the official app. That is
  deliberate: a copied profile and the shared `~/.orca` credential files still decrypt. macOS asks
  once whether Orcastra may use that key.
- **App name.** `app.setName('Orcastra')` runs after ready only (upstream's identity seam); the
  pre-ready name, and so the Keychain item and Electron's default paths, is untouched.
- **UI copy.** One i18next post-processor (`forkBrandingPostProcessor`), registered in
  `createOrcaI18n`, brands every string that main and the renderer translate: `translate()`,
  `translateMain()`, `<Trans>` and `useTranslation`. It works in every language, and with English
  inline fallbacks, without touching `en.json` or any other upstream catalog.
  - It replaces the standalone word `Orca`. `Orca's`, `non-Orca` and `Orca-managed` are branded,
    and so is `Orca` next to CJK text (`Orca를`).
  - Official names are left alone: Orca Cloud, Relay, Mobile, Bots, Space and IDE, the Orca
    account (`Orca 계정`, `Orca-Konto`, `compte Orca` and the other catalog languages), the Orca
    Dark and Orca Light themes, and the nested Computer Use, Menu Bar and Agents apps.
  - Paths, handles and links are left alone too: `@Orca`, `Orca.app`, `~/Orca/`, `orca://`,
    `orca.dev`, and lowercase `orca` (the CLI command).
  - Interpolated values (repo names, paths, error text) pass through verbatim. A repo named
    "Orca" stays "Orca".
  - Plugin language packs pass through the same post-processor, so they are branded too.
  - It is off under Vitest (`process.env.VITEST`), so upstream's tests keep asserting upstream's
    "Orca" copy and never conflict on a sync. `fork-ui-copy.test.ts` turns it on with
    `setForkUiBrandingEnabled(true)`.
  - The few hardcoded names outside i18n are thin seams: the main window title, the tray tooltip
    and the "still running in the tray" notification title.
- **Icon: "Ensemble O".** Orca's fin and eye (upstream's MIT `logo.svg` strokes) break out of an
  amber calligraphic O. The O is thick at the lower left like Orca's tail and tapers to a baton
  point: the circle of agents the app conducts. It sits on a deep navy macOS tile (the 824/1024
  grid) with upstream's glossy white shading. The owner picked it from three concepts; the other
  two were a baton with a motion swish and a leap over a five-line staff.
  - Sources: `config/fork/branding/icon/orcastra-icon.svg` (app tile) and
    `orcastra-menu-barTemplate.svg` (black-on-transparent template, 44x28).
  - `generate-orcastra-icons.mjs` renders them with headless Google Chrome (no window; `CHROME`
    overrides the binary) and builds the icns with `iconutil`. The 16 to 64 px slots crop to the
    tile, as upstream trims its small slots. It needs macOS, and no ImageMagick or Xcode.
  - Its output, committed under `resources/fork/branding/`:
    - `orcastra.icns`: the bundle icon (Dock, Finder, About), set through `mac.icon` in the
      build overlay.
    - `orcastra-256.png`: the runtime "Classic" icon (window and Dock tile, the Settings
      preview), in place of `resources/icon.png`.
    - `orcastra-1024.png`: a preview copy; it is not packaged.
    - `orcastra-menu-barTemplate{,@2x}.png`: the macOS menu bar icon.

  Edit the SVGs, then rerun the generator. Upstream's alternate icons (Watercolor, Blue) and
  imported custom icons are unchanged.

### What is separate and what is shared

Separate because it lives under userData: settings and workspaces, the runtime metadata the CLI
reads, the terminal daemon and its `daemon-host/` copy, sockets, shell integration (the
`shell-wrappers/` ZDOTDIR wrappers; nothing is written to the user's rc files), logs (inside the
app), Chromium storage, chat scratch, and the single-instance lock.

Bots and chat-connector state are separate too. `profileStateRoot()` sends only the official
profiles (`<appData>/orca`, `orca-dev`, `~/.orca`) to `~/.orca`; for Orcastra it is its userData.
So Orcastra's bots live in `<userData>/bots`, and Telegram and Lark state in `<userData>/<connector>`.
That is deliberate: both apps run at once on one Mac, and sharing `~/.orca/bots` would start the
same bots twice, answering twice and editing the same memory files. A bot made in one app does not
show in the other. A Linux server where only Orcastra runs can share them with a symlink,
`ln -s ~/.orca/bots ~/.config/orcastra/bots`; the owner's Coder pod does this after moving off
the official server.

If a paired server's bots do not show in the sidebar, check Settings > Bots > Enable bots: the
first-bot card's Skip turns it off for every host, paired servers included (upstream behavior, kept
as is). A fresh Orcastra profile shows that card, since it has no local bot.

Shared on purpose, safe as is:

- **`~/.orca/`**: agent-hook scripts, keybindings, Claude theme sync, and credentials kept under
  the home folder (Google, Linear, bot tool credentials, OpenAI, MiniMax and ZCode keys).
  Upstream designs these per user, shared by every profile (`--user-data-dir` profiles already
  share them). Bots and Telegram/Lark state are not shared; see above.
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
| shared | `src/shared/fork/branding/fork-ui-copy.ts`           | `brandForkUiCopy()` and the i18next post-processor for UI copy             |
| build  | `config/fork/branding/electron-builder-branding.cjs` | appId, productName, protocol, `publish: null`, dmg name, icon              |
| build  | `config/fork/branding/icon/`                         | Icon SVG sources and `generate-orcastra-icons.mjs`, which renders them     |
| assets | `resources/fork/branding/`                           | `orcastra.icns`, `orcastra-256.png`, `orcastra-1024.png`, tray templates   |

`electron-builder-branding.cjs` repeats the constants of `branding.ts` (a `.cjs` build file cannot
import TypeScript); change both together.

## Seams

```sh
git grep -n "fork(branding)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**' ':!config/fork/**'
```

| Upstream file                                                      | What to re-apply                                                                                                                  |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `config/electron-builder.config.cjs`                               | Last line: `module.exports = require('./fork/branding/electron-builder-branding.cjs')(module.exports)`                            |
| `resources/darwin/bin/orca`                                        | `ELECTRON="$CONTENTS/MacOS/Orcastra"`; the `orcastra` block before `SESSION_CLI=` that unsets `ORCA_*` from another app's session |
| `src/main/startup/main-process-preflight.ts`                       | Call `applyForkBrandingStartup(isDev)` right after `configureDevUserDataPath(isDev)`                                              |
| `src/main/startup/profile-startup/single-instance-lock.ts`         | `second-instance`: pass `argv.map(toUpstreamOrcaUrl)`                                                                             |
| `src/main/startup/profile-startup/dev-instance-identity.ts`        | `BASE_APP_NAME = FORK_APP_NAME`, `BASE_APP_USER_MODEL_ID = FORK_APP_ID`                                                           |
| `src/main/startup/open-routing/orca-protocol-registration.ts`      | Windows registration uses `FORK_URL_SCHEME` instead of `'orca'` (2 places)                                                        |
| `src/main/updater/updater-service.ts`                              | `const updater: UpdaterSetup = new ForkUpdaterSetup()`; `UpdaterSetup` becomes a type import                                      |
| `src/cli/runtime/profile/metadata.ts`                              | `getPlatformUserDataPath`: `FORK_USER_DATA_DIR_NAME` instead of `'orca'` (3 platforms)                                            |
| `src/main/cli/installation/cli-install-constants.ts`               | `DEFAULT_MAC_COMMAND_PATH` uses `FORK_CLI_COMMAND_NAME`                                                                           |
| `src/main/cli/installation/cli-install-location.ts`                | `commandName`: `FORK_CLI_COMMAND_NAME` on macOS                                                                                   |
| `src/shared/i18n/orca-i18n-instance.ts`                            | Import; `i18n.use(forkBrandingPostProcessor)` after the backend; `postProcess: [forkBrandingPostProcessor.name]` in init          |
| `src/main/window/createMainWindow.ts`                              | Initial `title`: `FORK_APP_NAME` instead of `'Orca'`                                                                              |
| `src/main/window/window-title-status.ts`                           | Main window base title: `FORK_APP_NAME` instead of `'Orca'` (2 places)                                                            |
| `src/main/window/main-window/main-window-close-lifecycle.ts`       | Tray-minimize notification title: `FORK_APP_NAME`                                                                                 |
| `src/main/tray/system-tray.ts`                                     | `baseTooltip()`: `FORK_APP_NAME` (production tooltip; the DEV tooltip stays)                                                      |
| `src/main/tray/mac-menu-bar-image.ts`                              | Menu bar template imports point at `resources/fork/branding/orcastra-menu-barTemplate{,@2x}.png`                                  |
| `src/main/window/desktop-integration/app-icon.ts`                  | `classicIcon` import points at `resources/fork/branding/orcastra-256.png`                                                         |
| `src/main/window/desktop-integration/async-window-icon.ts`         | Same `classicIcon` import                                                                                                         |
| `src/renderer/src/components/settings/appearance/app-icon-urls.ts` | `classicIconUrl` import points at `resources/fork/branding/orcastra-256.png`                                                      |

`src/main/index.ts` and `main-process-preflight.ts` sit at the 300-line lint cap. Keep their seams
to a call or an import; put logic in `fork-branding-startup.ts`.

If upstream adds a public entry point to `UpdaterSetup` that can reach the network (a new kind of
check or download), override it in `ForkUpdaterSetup` too.

## Not covered yet

- The Linux desktop app and its `orca-ide` command name, the Windows CLI command name, and the
  Windows uninstaller's profile paths.
- Links built by Orca Cloud and orca.dev (and pairing codes) say `orca://`; see the URL scheme
  decision above.
- The headless server's own updater (`src/main/orcad/updates/`) still reads stablyai/orca
  releases. Upstream gates it off on arm64 Linux, so the owner's arm64 pod is safe; on x64 a
  supervised Orcastra server could be offered the official release. Update the server with the
  fork's tarball instead.
- Nested helper apps (`Orca Agents.app`, `Orca Menu Bar.app`, `Orca Computer Use.app`) keep
  upstream's names and bundle ids.
- `src/main/observability/logs-directory.ts` falls back to `~/Library/Application Support/Orca/logs`
  for Node hosts started without an app environment.
- **Places that still say "Orca", and why:**
  - Official services and products: Orca Cloud, Orca Relay, Orca Mobile, the Orca account, Orca
    Bots, Orca Space, Orca IDE (the usage share card), and orca.dev and docs links. These are
    the official services Orcastra connects to.
  - Push notifications to the phone (`title: 'Orca'` in `src/main/runtime/push/`). The official
    Orca Mobile app shows them.
  - Text for agents and tools, not for people: bot preambles, bundled skills, hook config markers
    (`managed by Orca`), agent client info (`clientInfo.title: 'Orca'`), `TERM_PROGRAM=Orca`.
    These are protocol or prompt text, and the skills still say `orca` for the CLI.
  - Copy built outside i18n: hardcoded error and status strings in main (`Error(...)`, the Codex
    hook status), CLI output (`src/cli`, `englishTranslate`), and values interpolated into a
    translation, which pass through verbatim by design.
  - The Orca Dark and Orca Light theme names, upstream's Watercolor and Blue Orca icons, the
    `<title>` in `src/renderer/index.html` (main pins window titles, so it never shows), the DEV
    tray tooltip, and the nested helper apps above.

## Tests

```sh
pnpm test src/shared/fork/branding
node config/fork/branding/icon/generate-orcastra-icons.mjs   # regenerate icons (macOS)
```
