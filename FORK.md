# Orcastra fork guide

[hisdream86/orcastra](https://github.com/hisdream86/orcastra) is a fork of
[stablyai/orca](https://github.com/stablyai/orca). It follows upstream only at **release tags**
and adds its own features on top.

The goal is that moving to the next upstream release is a cheap, mostly clean rebase. To keep it
that way:

- Fork code lives in its own directories.
- Upstream files are touched only at thin, marked **seams**.

Read this whole file before changing code. Per-feature notes live in [`fork/features/`](fork/features/).

| Feature                 | Marker                     | Notes                                                                      |
| ----------------------- | -------------------------- | -------------------------------------------------------------------------- |
| Slack thread references | `fork(slack)`              | [fork/features/slack.md](fork/features/slack.md)                           |
| Slack intake            | `fork(slack-intake)`       | [fork/features/slack-intake.md](fork/features/slack-intake.md)             |
| Orcastra app identity   | `fork(branding)`           | [fork/features/branding.md](fork/features/branding.md)                     |
| Coder tunnel            | `fork(coder-tunnel)`       | [fork/features/coder-tunnel.md](fork/features/coder-tunnel.md)             |
| Idle workspace colors   | `fork(workspace-idle)`     | [fork/features/workspace-idle.md](fork/features/workspace-idle.md)         |
| Unread in the sidebar   | `fork(sidebar-unread)`     | [fork/features/sidebar-unread.md](fork/features/sidebar-unread.md)         |
| Hide folder roots       | `fork(folder-root-filter)` | [fork/features/folder-root-filter.md](fork/features/folder-root-filter.md) |
| Fork docs and tooling   | `fork(core)`               | This file; the seams are listed below                                      |

## Rules

1. **Never open PRs against stablyai/orca or push upstream.** All PRs go to
   `hisdream86/orcastra`, base `main`.
2. **Fork code goes in fork directories**; see [Adding a fork feature](#adding-a-fork-feature).
3. **Touch upstream files only at seams.** A seam is one import, one registration call or one
   extension point, marked with a comment naming the feature: `// fork(<feature>)`, or
   `{/* fork(<feature>) */}` in JSX, or `<!-- fork(<feature>) -->` in Markdown.
   - Keep the upstream lines themselves unchanged where you can: add a line, wrap an argument, or
     spread a prop after the upstream one, rather than rewriting the upstream expression.
4. **Never reshape upstream types or settings.**
   - Extend types from your fork module. For example, `WorkspaceAttachment['provider']` gets
     `| ForkAttachmentProvider` from `src/shared/fork/slack/`.
   - Store fork settings in your own file under the profile's `userData`, not in
     `GlobalSettings`.
   - Keep fork UI strings in your own catalog, not upstream's `en.json`.
5. **Check against the release base, not the default.** Run
   `pnpm check:changed --base="$(cat .fork-base)"`. The default base and `upstream/main` are not this
   fork's base; see [Sync with upstream](#sync-with-upstream-release-tags-only).
6. Upstream's own rules in `AGENTS.md` still apply: style guide, tests, never steal focus, and so on.

## Adding a fork feature

Pick a short kebab-case feature name, say `<feature>`. Then:

1. **Put the code in fork directories**, one per layer you need:

   | Layer    | Directory                          | Notes                                                               |
   | -------- | ---------------------------------- | ------------------------------------------------------------------- |
   | shared   | `src/shared/fork/<feature>/`       | Types, pure logic, node-only stores, IPC channel names, tests       |
   | main     | `src/main/fork/<feature>/`         | IPC handlers; register them with one call (see below)               |
   | preload  | `src/preload/fork/<feature>/`      | Extend `window.orcaFork`; never change upstream's `PreloadApi`      |
   | renderer | `src/renderer/src/fork/<feature>/` | Components, hooks, `locales/en.json` string catalog                 |
   | cli      | `src/cli/fork/<feature>/`          | Specs, handlers and flag help, wrapped into upstream's registries   |
   | build    | `config/fork/<feature>/`           | Packaging overrides applied over upstream's electron-builder config |

   Use the Slack feature as the working example for each pattern.
   - **IPC:** main registers handlers eagerly with `registerFork<Feature>Handlers()`, called once in
     `register-core-handlers.ts`. Channel names are prefixed `fork:<feature>:`.
   - **Preload:** the preload adds a key to `window.orcaFork`, exposed by a side-effect import in
     `src/preload/index.ts`. Declare its type with `declare global { interface Window … }` in the
     shared fork module.
   - **Settings:** read and write `<userData>/fork-<feature>-*.json` from main and the CLI, async and
     atomic (temp file, then rename); main must not use sync fs. The Settings UI goes through the
     preload bridge, unless the setting belongs to a runtime: then it calls the feature's runtime
     RPC on the host picked in Settings (`settingsHostScope`), as Slack intake does.
   - **Strings:** keep a catalog in `src/renderer/src/fork/<feature>/locales/en.json`, read through
     a small helper (`useSlackText()` in Slack's case). Do not call upstream's `t()` with fork keys,
     because its catalog checks would require them in upstream's `en.json`. The helper passes the
     template through `brandForkUiCopy()`, so "Orca" in fork copy shows as Orcastra.
   - **ASCII in regexes:** write non-ASCII in regex literals and `String.raw` templates as
     `\uXXXX`. esbuild escapes everything else, but these stay raw and the Linux server bundle
     (`orca-server-linux-*.tar.gz`) refuses non-ASCII. `src/shared/fork/core/fork-source-ascii.test.ts`
     checks it.
   - **CLI:** wrap upstream's spec list and handler group in their registry files, as Slack does in
     `src/cli/specs/index.ts` and `reference-handler-group.ts`. Do not edit upstream handlers.
   - **Tests:** keep them inside the fork directory, for example
     `src/shared/fork/<feature>/*.test.ts`. Test only logic where a silent regression is costly, per
     `AGENTS.md`.

   **Shared fork extension points** live in `fork/core/` and are shared by every feature:
   - `window.orcaFork` is exposed **once**, by `src/preload/fork/core/expose-orca-fork-api.ts`,
     which builds it from each feature's bridge (`src/preload/fork/<feature>/fork-<feature>-bridge.ts`).
     Its type, `OrcaForkApi`, is in `src/shared/fork/core/orca-fork-api.ts`, one key per feature.
     `contextBridge.exposeInMainWorld` cannot be called twice for one key, so never call
     `exposeInMainWorld('orcaFork', …)` from anywhere else; add your bridge and key there.
   - `ForkAttachmentProvider` (fork providers on `WorkspaceAttachment`) is in
     `src/shared/fork/core/fork-attachment-provider.ts`; add a provider to its union, its guard
     and `FORK_ATTACHMENT_PROVIDER_LABELS` (mobile's provider label map spreads it).

2. **Add the seams** in upstream files, each marked `fork(<feature>)`, and as few as possible.
3. **Write `fork/features/<feature>.md`** with: what the feature adds, its layout, and a seam table
   (upstream file → what to re-apply after a conflict). Add a row for it to the feature table above.
4. **Keep the feature to one or a few commits**, so each sync replays little.
5. **Verify** with typecheck, your fork tests and
   `pnpm check:changed --base="$(cat .fork-base)" --maxWorkers=3`. Also run:
   - the [CI typechecks](#ci-on-the-fork): local `tc:*` misses some errors CI reports;
   - the upstream tests next to every seam you added or changed (for example
     `pnpm test src/main/ipc/pty/delivery --maxWorkers=2` for a seam in `src/main/ipc/pty/`). A seam
     runs inside upstream code, so upstream's own tests are where it breaks.

   Prove UI changes in a running build (see [Build and run](#build-and-run)).

`git grep -n "fork(<feature>)"` is the source of truth for a feature's seams. The table in its
notes is a guide to what each seam does.

```sh
git grep -n "fork(" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**' ':!config/fork/**'   # every seam, all features
```

## Branches and pull requests

- `main` is `<release tag> + fork commits`. The tag it sits on is recorded in `.fork-base`.
- Work on a feature branch from `main` and open a PR into `main` of **hisdream86/orcastra**.
  PRs are merged with **rebase-merge**, which keeps `main` a short, linear stack on the tag.
- **Merge only after PR Checks and Mobile Checks (when it runs) pass** on the PR (see
  [CI on the fork](#ci-on-the-fork)). Wait for them with `gh pr checks <n> -R hisdream86/orcastra --watch`.

```sh
git fetch origin
git switch -c feat/<feature> origin/main
# … commit …
git push -u origin feat/<feature>
gh pr create -R hisdream86/orcastra --base main --title "…" --body "…"
```

`gh` defaults to the **parent** repository (stablyai/orca) for a fork, so always pass
`-R hisdream86/orcastra`. Alternatively, run `gh repo set-default hisdream86/orcastra` once per
clone. Never push to the `upstream` remote.

## Sync with upstream (release tags only)

The fork follows upstream **only at release tags** (`vX.Y.Z`), never `upstream/main` HEAD.

Release tags are **not on `upstream/main`**. A release is cut from upstream `main` plus a few
cherry-picked fixes, so the tag commit sits on its own side branch. Never rebase onto
`upstream/main` and never use it as a check base.

`.fork-base` (committed, one line) names the tag `main` is currently built on. To move to a new
release:

```sh
OLD=$(cat .fork-base)                       # e.g. v1.4.310
NEW=v1.4.400                                # the new upstream release tag
git fetch upstream --tags
git fetch origin
git switch main && git reset --hard origin/main
OLD_MAIN=$(git rev-parse main)              # needed to move open branches afterwards

git rebase --onto "$NEW" "$OLD" main        # replay the fork commits onto the new release
# On a conflict, keep upstream's change and re-apply the seam described in fork/features/<feature>.md.
# Then: git add <file> && git rebase --continue

echo "$NEW" > .fork-base
git commit -m "chore(fork): base on $NEW" .fork-base

pnpm install --frozen-lockfile              # the lockfile changes between releases
pnpm -C mobile install --frozen-lockfile
pnpm tc:node && pnpm tc:web && pnpm tc:cli
pnpm typecheck:ci                           # CI's typecheck (bun), see "CI on the fork"
(cd mobile && node ../config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs \
  --compiler=bun --project=mobile/tsconfig.json && node scripts/check-tests-typecheck-ratchet.mjs)
pnpm test src/shared/fork src/main/fork     # every fork feature's tests
# plus the upstream tests next to every seam that conflicted
pnpm check:changed --base="$NEW" --maxWorkers=3
git push --force-with-lease=main:"$OLD_MAIN" origin main

# Each open fork branch: move only its own commits onto the new main.
git rebase --onto main "$OLD_MAIN" feat/<feature>
git push --force-with-lease origin feat/<feature>
```

Then re-check the workflows (see [CI on the fork](#ci-on-the-fork)) and rebuild (below). The
version reads `<new tag version>-local.<time>.<commit>`.

If an `upstream` remote is missing, add it with
`git remote add upstream https://github.com/stablyai/orca.git`.

## CI on the fork

Upstream's GitHub Actions workflows run on this fork too: PR Checks on every PR, Mobile Checks on
PRs that touch `mobile/`, `src/shared/` or other paths mobile imports, and the push workflows
(lint, guards, Mobile Checks, cache warmers and so on) on `main`.

- **Never edit or delete upstream workflow files** (`.github/workflows/`). They would conflict at
  every sync.
- A workflow that does not fit the fork (it needs upstream's secrets or settings, publishes a
  release, or enforces upstream's PR policy) is turned off in the repo instead:

  ```sh
  gh workflow disable "<workflow name>" -R hisdream86/orcastra
  gh workflow list -R hisdream86/orcastra --all     # state of every workflow
  ```

- **Re-check after each sync.** New upstream workflows arrive enabled. Run the list above, and
  disable any new workflow that does not fit, adding it below with the reason.
- **PR Checks and Mobile Checks (when it runs) must pass** before a fork PR merges. A seam can
  break upstream's own tests and typechecks, so their failures count as the fork's.
  - **Known failure: the PR Checks `package` job** (and the `PR checks passed` summary after it).
    It runs when a PR touches packaging-relevant paths such as `src/cli/`. Its step "Verify
    root-package marker payloads" reads `./opt/Orca/resources/package-type` from the Linux deb and
    rpm, but `fork(branding)` installs them under `/opt/Orcastra`. The fork ships no Linux desktop
    app, so this job does not block a merge. Every other PR Checks job, and Mobile Checks, must
    still pass.

Disabled workflows and why:

| Workflow                             | File                                                         | Why                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| PR description                       | `.github/workflows/pr-description.yml`                       | Checks upstream's PR template; fork PRs do not use it.                                                         |
| Mobile Android Dependency Submission | `.github/workflows/mobile-android-dependency-submission.yml` | Dependency graph is off on the repo, and the fork ships no mobile app.                                         |
| Mobile Android Release               | `.github/workflows/mobile-android-release.yml`               | Tag-triggered store release; the fork has no signing keys, and an upstream tag pushed here must not start one. |
| Mobile iOS Release                   | `.github/workflows/mobile-ios-release.yml`                   | Tag-triggered store release; the fork has no signing keys, and an upstream tag pushed here must not start one. |
| Pullfrog                             | `.github/workflows/pullfrog.yml`                             | Upstream's manual Claude automation; needs upstream's secrets.                                                 |

To turn one back on: `gh workflow enable "<workflow name>" -R hisdream86/orcastra`.

After each upstream sync, compare `gh workflow list -R hisdream86/orcastra --all` with this table:
new upstream workflows arrive enabled and need the same review.

### Local commands that match CI

Local `pnpm tc:*` and `check:changed` pick the **tsrs** compiler on Apple silicon. CI's typecheck
runs **bun** (`pnpm typecheck:ci`), which also reports project-membership errors such as TS6307
("File ... is not listed within the file list of project"). Mobile is its own package and is not
covered by the root checks at all. Before pushing, run:

```sh
pnpm typecheck:ci                                          # CI's typecheck job
pnpm -C mobile install --frozen-lockfile                   # once per workspace
(cd mobile && node ../config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs \
  --compiler=bun --project=mobile/tsconfig.json && node scripts/check-tests-typecheck-ratchet.mjs)
```

Only a web project error? `node config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs --compiler=bun --project=config/tsconfig.tc.web.json`
checks just that project.

## Build and run

### Prerequisites (macOS on Apple silicon)

- **Node and pnpm** (pnpm through corepack is fine), then `pnpm install --frozen-lockfile` and
  `pnpm -C mobile install --frozen-lockfile` (`build:desktop` bundles the mobile web client).
- In the build command below, `&&` chains keep going in `set -e` scripts; run each step on its own
  line there, so a failed `build:desktop` cannot be packaged.
- **Rust (cargo).** Packaging compiles Rust helpers; install it with rustup.
- **Swift / Xcode Command Line Tools.** Upstream builds universal (x86_64 + arm64) Swift helpers.
  Command Line Tools alone lack the x86_64 Swift compatibility libraries, so the universal helper
  build fails.
  - Build each helper once for this Mac's own arch with `--single-arch`:

    ```sh
    node config/scripts/native-build/macos/build-computer-macos.mjs
    for h in keyboard-layout menu-bar notification-status process-footprint socket-owner; do
      node config/scripts/native-build/macos/build-$h-macos.mjs --single-arch
    done
    ```

  - Then build with `ORCA_REUSE_MACOS_NATIVE_HELPERS=1`, so `build:native` reuses them.
- **The x64 pass is expected to fail.** Upstream packages x64 and arm64, and the x64 native npm
  variants are not installed on an arm64 Mac.
  - electron-builder packs arm64 first, so `dist/mac-arm64/Orcastra.app` (plus its zip and dmg) is
    complete before the x64 pass fails with "requires native variants that are not installed".
  - That error and the non-zero exit are expected.

### Build

This is the command that produced the current app:

```sh
export ORCA_REUSE_MACOS_NATIVE_HELPERS=1
pnpm run build:desktop && pnpm run build:native && pnpm run ensure:electron-runtime
node --input-type=module -e "
import { getLocalBuildIdentity } from './config/scripts/desktop-distribution/macos/build-mac-local.mjs'
import { execFileSync } from 'node:child_process'
const id = getLocalBuildIdentity()
console.log('local build version', id.version)
execFileSync('pnpm', ['exec', 'electron-builder', '--config', 'config/electron-builder.config.cjs', '--mac', '--arm64'],
  { env: { ...process.env, ORCA_BUILD_COMMIT: id.commit, ORCA_LOCAL_BUILD_VERSION: id.version }, stdio: 'inherit' })"
```

The app lands in `dist/mac-arm64/Orcastra.app`. Its version reads
`<package version>-local.<timestamp>.<commit>`; check it with:

```sh
/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' dist/mac-arm64/Orcastra.app/Contents/Info.plist
```

### Run next to the official Orca

The fork builds as its own app, **Orcastra** (`com.hisdream86.orcastra`), with its own profile,
lock, CLI command and URL scheme, and with the updater off. Details and the reasoning are in
[fork/features/branding.md](fork/features/branding.md).

- **Just open it.** No flags are needed; its profile is `~/Library/Application Support/orcastra`.

  ```sh
  open dist/mac-arm64/Orcastra.app
  ```

  `--user-data-dir` still works for extra profiles.

- **It never updates itself.** "Check for Updates" reports no update; rebuild to move to a new
  release.
- **Install it anywhere,** `/Applications` included: it has its own bundle id and never replaces,
  or is replaced by, `Orca.app`.
- **CLI:** Settings → "Install CLI in PATH" creates `/usr/local/bin/orcastra`, next to the official
  `/usr/local/bin/orca`. In Orcastra's own terminals `orca` also means Orcastra.
- **Links:** Orcastra opens `orcastra://…` links; `orca://…` links go to the official app.
- **Keychain:** macOS asks once whether Orcastra may use the `orca Safe Storage` key; allow it.
  Both apps share that key, so copied profiles and `~/.orca` credentials keep working.
- **Before rebuilding, quit Orcastra.** Packaging replaces the bundle in `dist/` that it runs from.

A profile from an earlier fork build (for example `~/Library/Application Support/orca-slack`)
is left alone; to move its data over, see
[Use your existing fork profile](fork/features/branding.md#use-your-existing-fork-profile).

## Shared fork seams (`fork(core)`)

```sh
git grep -n "fork(core)" -- ':!fork/' ':!FORK.md' ':!src/**/fork/**'
```

| Upstream file                                                                              | What to re-apply                                                                                                    |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                                                                | The short "This repository is a fork" section near the top, pointing agents to this file                            |
| `config/tsconfig.tc.web.json`                                                              | `"../src/preload/fork/**/*"` in `include`, after `"../src/preload/index.ts"`                                        |
| `src/preload/index.ts`                                                                     | Side-effect import `./fork/core/expose-orca-fork-api`                                                               |
| `src/cli/discovery/command-scoped-flag-help.ts`                                            | Import `forkFlagHelp` from `../fork/core/fork-flag-help`; return `forkFlagHelp(command, flag) ?? <upstream lookup>` |
| `src/shared/worktree/types.ts`                                                             | Import `ForkAttachmentProvider`, then add `\| ForkAttachmentProvider` to `WorkspaceAttachment['provider']`          |
| `src/shared/workspace-attachments/workspace-attachment-normalization.ts`                   | Import `isForkAttachmentProvider` from `fork/core` (its uses are `fork(slack)` seams)                               |
| `src/shared/workspace-attachments/workspace-attachments.ts`                                | Same import                                                                                                         |
| `src/shared/workspace-attachments/workspace-reference-identity.ts`                         | Same import                                                                                                         |
| `src/renderer/src/components/sidebar/workspace-card/review/workspace-reference-details.ts` | Same import                                                                                                         |
| `src/renderer/src/lib/workspace/search/worktrees/worktree-palette-evidence.ts`             | Same import                                                                                                         |

Files that are fork-only and never conflict: `FORK.md`, `.fork-base`, `fork/` (feature notes),
`config/fork/`, and every `src/**/fork/` directory.
