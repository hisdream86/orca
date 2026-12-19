# Fork feature: Slack intake (`fork(slack-intake)`)

General rules, sync and build are in [FORK.md](../../FORK.md). It builds on the Slack thread
references of [slack.md](slack.md).

## What it adds

Orcastra watches Slack for new messages meant for the owner and hands each one to an Orca bot
(**Taskcatcher** by default) on the same runtime. Slack intake only **detects**, deterministically
and with no AI; the bot does all the judgment: whether to answer, which project, whether to make a
workspace or start an agent. It runs inside the Orca runtime, so in the desktop app, an Electron
`orca serve` and a headless orcad `orca serve` alike.

### Detect (no AI)

Every 60 s, or as the [schedule](#schedule) says, the runtime reads Slack with the owner's user
token (xoxp) and finds three kinds:

- **mention**: `search.messages` for `<@OWNER>`, newest first, at most 3 pages of 100, from a
  10-minute overlap before the watermark (the newest handled message). A hit must have `<@OWNER>`
  in its text. Search returns an empty `text` for a message an app built from blocks or
  attachments, so such a message's text is read from them: header and section text, section
  fields, context elements and attachment text.
- **thread-reply**: new replies in threads the owner took part in (posted the root or any reply).
  - Which threads: `search.messages` for `from:<@OWNER>` over the last 7 days (at most 2 pages,
    so the owner's 200 newest messages) names each thread the owner posted in, from the
    `thread_ts` in each hit's permalink. The 30 threads the owner posted in most recently are
    watched, leaving out unreadable channels (below). This search runs at most every 5 minutes.
  - New replies: each tick reads 10 watched threads with `conversations.replies`, in rotation (30
    threads: each is read every 3 ticks). A thread is read from where it was last read through,
    less 60 s; a newly watched one from the owner's own newest message in it, so replies the owner
    already answered are not handed off. The root itself is never a thread-reply.
  - Unreadable channels: on Enterprise Grid, search also finds threads in channels this
    workspace-scoped token cannot open (other org workspaces, Slack Connect, left or deleted
    channels). When `conversations.replies` answers `channel_not_found`, `not_in_channel`,
    `is_archived`, `access_denied` or `team_access_not_granted`, the channel is set aside
    (`unreadable` in the state, at most 200) instead of reported as an error: none of its threads
    is read again, and its watch slots go to other threads. After 7 days it is tried again, so a
    later invite or a new token recovers it.
- **dm**: DMs and group DMs. `users.conversations` (types `im,mpim`, up to 1000, cached for 30
  minutes) lists them. Each tick reads 10 with `conversations.history`: up to 5 the owner wrote in
  recently (from the participation search), then the rest in rotation. Each is read from where it
  was last read through, less 60 s, else from the floor below.

Rules for all three:

- **Floor:** nothing older than the max age (24 h), or than when intake first started, is handed
  off. The first start begins from now.
- **Dedupe:** per `<channel>/<ts>`, across kinds. A message found as several kinds is handed off
  once, labelled mention, else dm, else thread-reply. A ledger of handled keys makes the overlaps
  safe.
- **Order:** oldest first, at most 5 hand-offs per tick.
- **Failures:** a failed hand-off stops the tick, so nothing passes it. It is retried next tick and
  recorded as skipped after 5 failed attempts, so one message cannot wedge the queue. A thread or
  DM moves its read-through point only once nothing read from it still waits.
- **Skipped:** the owner's own messages, bot messages and excluded users (none by
  default; set them with `--exclude`, e.g. a notification app's user id), plus membership and
  channel-setting notices. Skips are listed in the recent outcomes as `skipped` with the reason,
  except own messages and excluded users (routine, and the owner's own choice); at most 20 skipped
  rows are kept among the 50, so skips never push hand-offs out.
- **Bot messages:** a message is a bot's when it is a `bot_message`, or carries app markers
  (`bot_id`, `bot_profile`, `app_id`) with no `user`. A person can post through an app with their
  own token ("Sent using <app>"): the message carries the app's `bot_id` but its `user` is the
  person. An app posting as its bot user looks the same, so for app markers with a `user`,
  `users.info` decides (`is_bot`, cached a day per user). Search hits carry no app markers, so
  there a message with a `user` that has blocks or attachments but no text counts as posted
  through an app too, and `users.info` decides. Without `users:read` (or on another error, retried
  after an hour), a mention is handed off for the bot to judge, while a DM or thread reply counts
  as a bot's and its skip names the error. A rate limit ends the tick.
- **Relay bots:** some bots post people's messages for them, for example a translation app that
  reposts each message as a bot message (no `user`, the app's `bot_id`, `username` = the person's
  name). Their bot ids (B...) can be listed (`--add-relay-bot`, none by default). A listed bot's
  message counts as the person it posts as: not a bot's, its author the `username`, its detail
  `(via <bot name or id>)`, and the mention, thread-reply and DM rules apply as to anyone's. It has
  no `user`, so it is never the owner's own or an excluded user's (a relayed copy of the owner's
  own message is handed off too, for the bot to judge). Other bots stay skipped; a skipped bot
  message posted under a name says `bot message (<bot id>, posts as <name>)`, so a candidate is
  easy to find in the status. Search gives a bot's message an empty `user` and no `bot_id`, so a
  mention without a `user` is read once with `conversations.replies` (cached per message) to learn
  which bot posted it.
- **Rate limits:** at most about 40 calls per tick (search is Tier 2, the rest Tier 3).
  A 429 ends the tick and waits out `Retry-After`. Any other error reading one thread, DM or kind
  (auth, `missing_scope`, network), except an unreadable channel, skips it for this tick and shows
  in the status as the last error.

Limits of the thread-reply approach, all deterministic:

- A thread is watched only while the owner's post in it is among their 200 newest messages of the
  last 7 days, and the thread among the 30 most recent. Older participation is not followed.
- Search indexing lags a little, so a thread the owner just joined is picked up a few minutes
  later. Its replies are still read from the owner's own post, so none are missed.
- A reply can wait up to 3 ticks for its thread's turn in the rotation. DMs nobody wrote in
  recently can wait one full rotation (for example 150 DMs: 15 ticks).
- Replies inside DM threads are found only when the owner took part in that thread (history
  returns top-level messages).

### Schedule

Without a schedule the runtime polls every `pollIntervalSeconds` (default 60 s). With one
(`schedule` in the settings), the interval depends on the time in the schedule's timezone:

- **Windows:** weekday time ranges with their own interval, e.g. Mon-Fri 08:00-20:00 every 60 s.
  Start is inclusive, end exclusive; a window ends on the day it starts (split overnight ones).
  The first matching window wins; at most 8.
- **Default interval:** any other time, weekends included, and **all day on a public holiday**.
- **Timezone:** an IANA name, read through `Intl`. A new schedule starts from the polling host's
  own zone (UTC when the runtime cannot name it); once set, the host clock's zone and DST do not
  matter.
- **When to wake:** after each poll the next wait is the interval at that moment. When the interval
  changes sooner (08:00 during a 10-minute wait), the poller wakes at that minute and decides
  again, so the first 08:00 poll is on time. The interval is re-read every wake, so a schedule
  change applies from the last poll. `orca slack-intake poll` polls at once, whatever the interval;
  only a Slack rate-limit backoff (`backoffUntil` in the state) holds it.
- **Holidays (`holidays: none`, the default; `kr` turns them on):** Korean public holidays come from
  Google's public Korean holiday calendar
  (`https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics`),
  fetched by the polling runtime with a plain anonymous GET (no cookies, token or user data).
  - **Which entries count:** that calendar lists public holidays and observances alike, and marks
    each in its DESCRIPTION: `공휴일` (public holiday) or `기념일` (observance, e.g. 식목일,
    어버이날, 스승의날, 국군의날, 크리스마스 이브, 섣달 그믐날, which are working days). Only
    all-day events whose description's first line is `공휴일` (or `Public holiday`, as the English
    calendar says) count. Substitute holidays (`쉬는 날 …`), election days and multi-day
    holidays such as 설날 and 추석 are marked `공휴일`, so they count; an event with no description
    (old exports) counts too. Timed and cancelled events never do. In December 2026 this gave 22
    days for 2026.
  - **Cache:** the dates go to `fork-slack-intake-holidays.json` beside the state. A good fetch is
    refreshed after a day. A failed fetch keeps the cached dates and is retried after a day, or
    after an hour when there is no cache yet. A response that is not iCalendar or lists no public
    holiday is a failure. Status never fetches; it reads the cache.
  - **No cache and no fetch:** holidays follow the weekday rules, and status says so ("Holidays:
    not loaded …; holidays follow the weekday rules until they load").

```sh
orca slack-intake set --schedule 'Mon-Fri 08:00-20:00 60s' --schedule-default 10m --timezone America/New_York
orca slack-intake set --schedule 'Mon-Fri 08:00-12:00 60s; Mon-Fri 13:00-20:00 2m'   # replaces the windows
orca slack-intake set --schedule-default 15m      # changes only the default interval
orca slack-intake set --timezone Asia/Seoul --holidays kr   # Korean public holidays poll at the default
orca slack-intake set --holidays none             # holidays follow the weekday rules
orca slack-intake set --schedule off              # back to --interval
```

Days are `Mon-Fri`, `1-5` (1 = Monday), `Sat,Sun`, `Fri-Mon`, `weekdays`, `weekends` or `daily`;
intervals `60s`, `10m`, `1h` (30 s to 1 h). Each flag changes only its part; a first schedule
starts from the host's timezone, the fixed interval as its default, no windows and no holidays.
With `--timezone Asia/Seoul --holidays kr`, `status` shows:

```text
Interval 60s now (Mon-Fri 08:00-20:00 Asia/Seoul) until 20:00
Schedule (Asia/Seoul): Mon-Fri 08:00-20:00 60s; 10m otherwise and on holidays
Holidays: Korean public holidays, 22 days in 2026, updated 2026-12-16 05:56 UTC
```

`--json` has `plan` (interval, reason, local time, next change, holiday cache summary). A runtime
built before schedules sends no `plan`; clients then show the fixed interval.

### Hand off

- **Path:** each message goes to the bot through the same runtime method that
  `orca orchestration send --to bot:<name> --type handoff` calls: `orchestration.send`, dispatched
  in process with the CLI's identity, as plugins call runtime methods. There is no CLI subprocess,
  Orca Cloud or webhook. With no sending agent, the request is the owner's.
- **Content:** the subject is `Slack <kind> in <channel>: <summary>`, which titles a new chat. The
  body has `kind`, `channel` (id and name), `ts`, `thread_ts`, `permalink`, `author` and the text,
  then its context:
  - In a channel: the full thread (root first, as read with `conversations.replies`; long threads
    keep the root and the newest replies).
  - In a DM or group DM: the conversation's last 20 messages up to this one, oldest first
    (`conversations.history` with `latest`), since DMs are rarely threaded. When the message is in
    a thread inside the DM, that thread is added too.
- **Which chat** (`threadChats` in the state). The first message of a group goes with
  `--chat new`, and the chat it lands in is remembered; later messages of the group go to it. When
  the remembered chat is gone (`bot_chat_not_found`), a new chat is started.
  - **Channel thread:** one chat per Slack thread (`<channel>/<thread ts>`), kept for 30 quiet days.
  - **DM or group DM:** one chat per conversation (`<channel>`), its threads included, so DM
    messages don't each open a chat. The chat is reused while the conversation stays active: after
    3 days with no hand-off from it, the next message starts a new chat. Each hand-off renews the
    3 days.
- **No bot, or a failed send:** the message is not passed (see Failures above), so it waits until
  the bot exists or the send works, then is skipped after 5 attempts.
- Slack thread references (the [slack](slack.md) provider) are untouched; the bot can link a
  thread to a workspace with them.

### Archive and clean up

The chats intake makes (one per Slack thread or DM conversation, in `threadChats`) would pile up in
the bot's sidebar. At most once an hour, after a tick, the poller sweeps them:

- **Which chats:** those whose last hand-off is 3 days old, oldest first, at most 10 per sweep.
  Only chats in `threadChats` are considered, so nothing intake did not create. A chat is kept when
  it is a Home chat, not one of the bot's own chats, running (a turn, or an approval or question
  waiting), has a Needs you item (its own or a Home hand-off it made; when the items cannot be
  read it is kept too), or saw any activity in the last 3 days. A chat that no longer exists is
  forgotten.
- **Archive first:** the whole chat, every session of its `/clear` lineage, read through the chat
  host's own history (`host.history`, `own-agent` scope, paged back to the start; shortened
  messages read whole with `historyItem`). If the history cannot be read to its start, nothing is
  deleted. It is written as Markdown to `~/.taskcatcher/archive/<YYYY-MM>/<channel>-<thread ts>.md`
  (DMs `<channel>-dm-<first ts>.md`; `-2`, `-3` … rather than replace an earlier one) with a temp
  file and rename, mode 0600, then checked to be a non-empty file. It holds the Slack link, the
  channel, the bot chat, its time span, the workspaces its workers ran in and its items when
  known, the permalinks handed off, then every message in order with UTC times: hand-offs, the
  bot's replies, owner messages, one line per tool call with its command, results cut at 1000
  characters.
- **Then delete:** the facts are read again (it may have woken meanwhile), then the chat is deleted
  with `deleteOrcaChat`, the same path as the sidebar's Delete chat (`agentSession.delete`), which
  itself refuses Home chats, group rooms and chats an orchestration waits on.
- **Failures:** when reading, writing or deleting fails, the chat stays, the archive just written is
  removed (no duplicates), and the sweep tries again next hour. A chat failing two sweeps in a row
  shows in status.
- **Pointer:** the archive path is kept per thread key (`archive.byThread`, 500 at most, for 90
  days). When a later message for that thread or DM starts a new chat, its hand-off carries
  "Earlier conversation archived at <path>; read it for prior decisions."
- **Retention:** each sweep deletes `<YYYY-MM>/*.md` files older than 90 days in the archive folder
  (nothing else), and month folders left empty.

### Safety, settings and status

- **Safety:** never posts or reacts in Slack. The token is sealed with the host's secret store
  (`fork-slack-intake-token.json`, mode 0600), refused when the host cannot seal, and never logged or
  returned. One poller per profile: the process holding `fork-slack-intake.lock` polls, the others
  stay idle.
- **Scopes:** `search:read`, `channels:history`, `groups:history`, `im:history`, `mpim:history`,
  `im:read`, `mpim:read`, and `users:read` to tell a person posting through an app from a bot.
- **Settings and status:**
  - Settings → Automations → **Slack intake**: on/off, token, interval and max age, the schedule
    (read only: the interval now and why, the windows, the holiday cache; edited with the CLI),
    hand-off bot, the three kinds (each a switch, all on by default) and excluded users, then status with the
    last poll, last error, a quiet count of unreadable channels skipped, "N chats archived and
    cleaned up, last at <time>" with the archive folder (and the chats whose archive keeps failing),
    and recent messages (their kind and "handed to <bot> chat <id>", or why
    not, skipped rows muted with their author, with an Open thread link).
  - The group edits the host picked in the Settings host picker (badge "On <host>"): it calls the
    same `forkSlackIntake.*` runtime RPC as the CLI with `callRuntimeRpc(target, …)`, so a paired
    server's settings, token and poller are its own. A host whose runtime lacks the methods
    (`method_not_found`, not an Orcastra build) shows a note and no controls. Hidden in the web
    client.
  - The host client passes the host's settings through `normalizeSlackIntakeSettings`, so a
    server on an older or newer Orcastra build (another settings shape) cannot crash the group.
    Writes are patches, so this never rewrites the host's stored settings.
  - CLI, against the runtime it targets (local, or a paired server with `--environment`):

    ```sh
    printf %s "$SLACK_USER_TOKEN" | orca slack-intake token set   # verifies with auth.test, fills the owner id
    orca slack-intake set --bot Taskcatcher --kinds mention,thread-reply,dm --interval 60 --max-age 24
    orca slack-intake set --schedule 'Mon-Fri 08:00-20:00 60s' --schedule-default 10m
    orca slack-intake set --add-relay-bot B0000000001   # also --remove-relay-bot, --relay-bots (replace)
    orca slack-intake enable
    orca slack-intake status
    orca slack-intake poll
    ```

    `status` lists the relay bots (`Relay bots: ...`; `settings.relayBotIds` in `--json`). It
    prints `N unreadable channels skipped` when there are any; `--json` has their ids
    (`state.unreadable`, channel id -> when found). It prints the archive line and folder;
    `--json` has `state.archive` (counts, last sweep and archive, the 10 newest paths, failures,
    `folder`).

- **Data**, all in the profile's userData: `fork-slack-intake-settings.json` (no secrets),
  `fork-slack-intake-state.json` (watermark, start, ledger, read-through points, thread chats,
  unreadable channels, archive counts and pointers, rate-limit backoff, recent outcomes),
  `fork-slack-intake-holidays.json` (cached Korean public holiday dates, when fetched, last error),
  `fork-slack-intake-token.json` (sealed), `fork-slack-intake.lock`. Archives are outside the profile, in the server user's
  `~/.taskcatcher/archive/`.
- Settings from the earlier design (default project, channel map, agent) are dropped on read.

## Layout

| Layer    | Directory                             | Contents                                                                                                                                                                                                       |
| -------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shared   | `src/shared/fork/slack-intake/`       | Settings, schedule and wake decision, holiday ICS parsing and cache rules, state, messages and detection, poller tick, hand-off text and chat reuse over a port, files, chat archive sweep and Markdown, tests |
| main     | `src/main/fork/slack-intake/`         | Slack Web API client, sealed token store, holiday calendar fetch, bot port, chat archive port, service loop and lock, control, RPC methods                                                                     |
| renderer | `src/renderer/src/fork/slack-intake/` | Settings group, schedule row, host RPC client, host scope context, search entry, own string catalog (`locales/en.json`)                                                                                        |
| cli      | `src/cli/fork/slack-intake/`          | Specs, flag help, handlers and handler group for `orca slack-intake`                                                                                                                                           |

The hand-off reaches the runtime only through `SlackIntakeBotPort` (`slack-intake-handoff.ts`).
`slack-intake-bot-port.ts` implements it with an `RpcDispatcher` over upstream's
`DEFAULT_RPC_DISPATCH_CONFIG`, calling `orchestration.send` with the current
`ORCHESTRATION_CONTRACT_VERSION`, and reads the chat from the receipt's `message.to_handle`
(`orca_session_id:<id>`). When upstream changes that method or its receipt, only this adapter
changes.

The archive reaches the chat host only through `SlackIntakeChatArchivePort`
(`slack-intake-archive.ts`); `slack-intake-chat-archive-port.ts` implements it with upstream's
`getStructuredAgentSessionHost` (`history`, `historyItem`, `readStatusSummary`, the record store and
the `/clear` lineage resolver), `readBotChats`, the bot items store and `botWork.list`, and
`deleteOrcaChat`.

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
| `src/cli/fork/core/fork-flag-help.ts`                                                     | Fork-only: `forkSlackIntakeFlagHelp(command, flag) ??` in the chain (the upstream seam is `fork(core)`)                               |
| `src/cli/discovery/root-help-text-primary.ts`                                             | One `slack-intake` help line                                                                                                          |
| `src/renderer/src/components/settings/automations/AutomationsSettingsPane.tsx`            | Render `<SlackIntakeSettingsGroup />` after the last group                                                                            |
| `src/renderer/src/components/settings/automations/automations-settings-search.ts`         | Add `getSlackIntakeSearchEntry()` to the entries                                                                                      |
| `src/renderer/src/components/settings/page/settings-setup-workflow-section-renderers.tsx` | Wrap `<AutomationsSettingsPane …>` in `<SlackIntakeHostScopeProvider value={model.settingsHostScope}>`                                |

## Tests

```sh
pnpm test src/shared/fork/slack-intake/slack-intake.test.ts
pnpm test src/shared/fork/slack-intake/slack-intake-relay.test.ts
pnpm test src/renderer/src/fork/slack-intake/SlackIntakeSettingsGroup.test.tsx
pnpm test src/main/fork/slack-intake/slack-intake-bot-port.test.ts
pnpm test src/shared/fork/slack-intake/slack-intake-archive.test.ts
pnpm test src/main/fork/slack-intake/slack-intake-chat-archive-port.test.ts
pnpm test src/shared/fork/slack-intake/slack-intake-schedule.test.ts
pnpm test src/main/fork/slack-intake/slack-intake-holiday-calendar.test.ts
```

They cover detection of each kind through a fake Slack API (mentions; thread replies only after
the owner's post, never the root; DMs from their read-through points); dedupe across kinds (a
mention that is also a reply in the owner's thread is handed off once); the bounded rotation; the
poller's floor, per-tick cap, stop-at-failure and give-up, silent skips and read-through points;
thread grouping (one chat per channel thread; one per DM or group DM, its threads included, and
a new one after 3 quiet days); the hand-off text (a DM's carries the recent conversation), chat
reuse and the new-chat fallback when a chat is gone; and that the Settings group reads and writes
only the picked host's runtime. `slack-intake-bot-port.test.ts` sends through upstream's real
`orchestration.send` on a test runtime with a bot: a new chat, the same chat again, `bot_not_found`,
and a new chat when the remembered one is gone. It is what fails if a release sync changes the
receipt or the refusal codes the hand-off reads.
`slack-intake-archive.test.ts` covers the archive rules (3 days; Home, not a bot chat, running,
Needs you or unreadable items, recent activity keep it), archive before delete, a failed delete
or a chat that woke keeping the chat and no archive file, the 90-day cleanup, and the pointer in
the next hand-off. `slack-intake-chat-archive-port.test.ts` runs the port on a test runtime with a
bot: it reads a chat made by a real hand-off whole, sees a Needs you item, and deletes the chat.
`slack-intake-schedule.test.ts` covers the interval on a UTC clock read in KST (weekday window,
its exclusive end, weekend, a holiday that starts at KST midnight), the next boundary (08:00 during
a 10-minute wait, none on a holiday morning, Friday night to Monday), a DST zone, the wake decision
(wake at the boundary; "poll now" right after a poll; a backoff holding it), the CLI window syntax,
settings from before schedules and damaged schedules, schedule patches, and ICS parsing (public
holidays kept, observances, timed and cancelled events dropped, multi-day expanded).
`slack-intake-holiday-calendar.test.ts` covers the fetch on a temp profile: no cache and a failed
fetch keep weekday rules, a good fetch is not repeated within a day, and a later failure (HTTP
error, or no holidays listed) keeps the cached dates.
The census tests that the RPC and CLI seams must keep passing are
`teammate-rules.test.ts`, `lazy-rpc-method-registry.test.ts` and
`handler-group-manifest.test.ts`, plus `generate-rpc-params-catalog.mjs --check`.
