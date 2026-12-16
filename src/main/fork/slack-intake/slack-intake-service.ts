import { readFile, rm, writeFile } from 'node:fs/promises'
import {
  handOffSlackMessage,
  SLACK_INTAKE_DM_HISTORY_MESSAGES,
  type SlackIntakeBotPort
} from '../../../shared/fork/slack-intake/slack-intake-handoff'
import type { SlackMessage } from '../../../shared/fork/slack-intake/slack-intake-format'
import {
  isSlackDirectConversation,
  isSlackUnreadableChannelError
} from '../../../shared/fork/slack-intake/slack-intake-message'
import { SlackIntakeDetector } from '../../../shared/fork/slack-intake/slack-intake-detect'
import {
  readSlackIntakeSettings,
  readSlackIntakeState,
  slackIntakeLockPath,
  writeFileAtomic,
  writeSlackIntakeState
} from '../../../shared/fork/slack-intake/slack-intake-files'
import { runSlackIntakeTick } from '../../../shared/fork/slack-intake/slack-intake-poller'
import {
  isSlackIntakeArchiveSweepDue,
  runSlackIntakeArchiveSweep,
  type SlackIntakeChatArchivePort
} from '../../../shared/fork/slack-intake/slack-intake-archive'
import type { SlackIntakePollerStatus } from '../../../shared/fork/slack-intake/slack-intake-status'
import type { SlackIntakeState } from '../../../shared/fork/slack-intake/slack-intake-state'
import { errorCode } from '../../../shared/fork/slack-intake/slack-intake-json'
import { slackIntakeWake } from '../../../shared/fork/slack-intake/slack-intake-schedule'
import { slackIntakePlanWithHolidays } from './slack-intake-holiday-calendar'
import { readSlackIntakeToken } from './slack-intake-token-store'
import { SlackApiError, SlackRateLimitedError, SlackWebApi, type SlackFetch } from './slack-web-api'

/** While disabled or locked out, how often to look again at settings and the lock. */
const IDLE_RECHECK_MS = 60_000

export type SlackIntakeServiceDeps = {
  userDataPath: string
  port: SlackIntakeBotPort
  /** Archives and deletes the chats intake made once they go quiet; absent, they stay. */
  archive?: { port: SlackIntakeChatArchivePort; root: string }
  fetch?: SlackFetch
  /** Fetches the public holiday calendar; tests pass a fake. */
  holidayFetch?: SlackFetch
  now?: () => number
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500)
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

/** One poller per profile: the process holding `fork-slack-intake.lock` polls; others stay idle. */
export class SlackIntakeService {
  private timer: ReturnType<typeof setTimeout> | null = null
  private ticking: Promise<void> | null = null
  private lockHeld = false
  private enabled = false
  private stopped = false
  private forceNext = false
  /** Rotation cursors and caches live as long as the token they read with. */
  private detector: { token: string; detector: SlackIntakeDetector } | null = null

  constructor(private readonly deps: SlackIntakeServiceDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  start(): void {
    this.stopped = false
    this.schedule(0)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    void this.releaseLock()
  }

  /** Keeps a headless host from idling out while it is the active poller. */
  keepsHostBusy(): boolean {
    return this.enabled && this.lockHeld && !this.stopped
  }

  pollerStatus(): SlackIntakePollerStatus {
    if (this.stopped) {
      return 'not-started'
    }
    return this.enabled && this.lockHeld ? 'running' : 'idle'
  }

  /** Re-read settings soon, e.g. after Settings or the CLI changed them. */
  wake(): void {
    this.schedule(0)
  }

  /** Polls now, ignoring the interval and schedule (not a rate-limit backoff); resolves when the tick ends. */
  async pollNow(): Promise<void> {
    this.forceNext = true
    await this.ticking
    await this.tick()
  }

  private schedule(delayMs: number): void {
    if (this.stopped) {
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.tick()
      },
      Math.max(0, delayMs)
    )
    // Never hold a quitting process open for the poller alone.
    this.timer.unref?.()
  }

  private tick(): Promise<void> {
    if (!this.ticking) {
      this.ticking = this.runTick().finally(() => {
        this.ticking = null
      })
    }
    return this.ticking
  }

  private async runTick(): Promise<void> {
    const { userDataPath } = this.deps
    let nextAt = this.now() + IDLE_RECHECK_MS
    let state: SlackIntakeState | null = null
    try {
      const settings = await readSlackIntakeSettings(userDataPath)
      this.enabled = settings.enabled
      if (!settings.enabled) {
        await this.releaseLock()
        return
      }
      if (!(await this.acquireLock())) {
        return
      }
      state = await readSlackIntakeState(userDataPath)
      const force = this.forceNext
      this.forceNext = false
      const plan = await slackIntakePlanWithHolidays({
        settings,
        userDataPath,
        nowMs: this.now(),
        fetch: this.deps.holidayFetch
      })
      const now = this.now()
      const wake = slackIntakeWake({
        plan,
        lastPollAt: state.lastPollAt,
        backoffUntil: state.backoffUntil,
        nowMs: now,
        force
      })
      nextAt = wake.nextAt
      if (!wake.poll) {
        return
      }
      const token = await readSlackIntakeToken(userDataPath).catch(() => null)
      if (!token || !settings.ownerUserId) {
        state = {
          ...state,
          lastPollAt: now,
          lastError: 'No Slack token saved. Set one with `orca slack-intake token set`.',
          nextPollAt: nextAt
        }
        await writeSlackIntakeState(userDataPath, state)
        return
      }
      const api = new SlackWebApi(token, this.deps.fetch)
      const isTransient = (error: unknown) => error instanceof SlackRateLimitedError
      if (this.detector?.token !== token) {
        this.detector = {
          token,
          detector: new SlackIntakeDetector(api, {
            isTransient,
            isUnreadable: (error) =>
              error instanceof SlackApiError && isSlackUnreadableChannelError(error.code)
          })
        }
      }
      const { detector } = this.detector
      const save = async (saved: SlackIntakeState): Promise<void> => {
        state = saved
        await writeSlackIntakeState(userDataPath, saved)
      }
      const result = await runSlackIntakeTick({
        settings,
        state,
        nowMs: now,
        detect: (input) => detector.detect(input),
        handOff: async (message, chatId, archivePath) => {
          // Context is best effort, except that a rate limit ends the tick.
          const read = (request: Promise<SlackMessage[]>): Promise<SlackMessage[]> =>
            request.catch((error) => {
              if (isTransient(error)) {
                throw error
              }
              return []
            })
          const direct = isSlackDirectConversation(message)
          const inThread = message.threadTs !== message.ts
          const [thread, recent] = await Promise.all([
            !direct || inThread
              ? read(api.threadMessages(message.channelId, message.threadTs))
              : Promise.resolve([]),
            direct
              ? read(
                  api.recentHistory(message.channelId, message.ts, SLACK_INTAKE_DM_HISTORY_MESSAGES)
                )
              : Promise.resolve([])
          ])
          return handOffSlackMessage({
            message,
            context: { thread, recent },
            bot: settings.handoffBot,
            chatId,
            archivePath,
            port: this.deps.port
          })
        },
        save,
        isTransient
      })
      let done = result.state
      const archive = this.deps.archive
      if (archive && isSlackIntakeArchiveSweepDue(done, now)) {
        done = await runSlackIntakeArchiveSweep({
          state: done,
          nowMs: now,
          teamUrl: settings.teamUrl,
          root: archive.root,
          port: archive.port,
          save
        })
      }
      await save({ ...done, nextPollAt: nextAt, backoffUntil: null })
    } catch (error) {
      const now = this.now()
      const limited = error instanceof SlackRateLimitedError
      if (limited) {
        nextAt = now + error.retryAfterSeconds * 1000
      }
      const current = state ?? (await readSlackIntakeState(userDataPath))
      await writeSlackIntakeState(userDataPath, {
        ...current,
        lastPollAt: now,
        lastError: message(error),
        nextPollAt: nextAt,
        backoffUntil: limited ? nextAt : current.backoffUntil
      }).catch(() => undefined)
    } finally {
      this.schedule(nextAt - this.now())
    }
  }

  private async acquireLock(): Promise<boolean> {
    const file = slackIntakeLockPath(this.deps.userDataPath)
    const mine = JSON.stringify({ pid: process.pid })
    try {
      await writeFile(file, mine, { flag: 'wx' })
      this.lockHeld = true
      return true
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        this.lockHeld = false
        return false
      }
    }
    let holder: number | null = null
    try {
      holder = Number(JSON.parse(await readFile(file, 'utf8')).pid) || null
    } catch {
      holder = null
    }
    if (holder === process.pid) {
      this.lockHeld = true
      return true
    }
    if (holder !== null && isAlive(holder)) {
      this.lockHeld = false
      return false
    }
    // A stale lock from a process that exited without releasing it.
    await writeFileAtomic(file, mine)
    this.lockHeld = true
    return true
  }

  private async releaseLock(): Promise<void> {
    if (!this.lockHeld) {
      return
    }
    this.lockHeld = false
    const file = slackIntakeLockPath(this.deps.userDataPath)
    try {
      if (Number(JSON.parse(await readFile(file, 'utf8')).pid) === process.pid) {
        await rm(file, { force: true })
      }
    } catch {
      // Already gone.
    }
  }
}
