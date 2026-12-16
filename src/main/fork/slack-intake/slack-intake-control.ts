import { homedir } from 'node:os'
import { slackIntakeArchiveRoot } from '../../../shared/fork/slack-intake/slack-intake-archive'
import {
  readSlackIntakeHolidayCache,
  readSlackIntakeSettings,
  readSlackIntakeState,
  writeSlackIntakeSettings
} from '../../../shared/fork/slack-intake/slack-intake-files'
import { applySlackIntakeSettingsPatch } from '../../../shared/fork/slack-intake/slack-intake-settings'
import {
  slackIntakePollPlanStatus,
  type SlackIntakeControl,
  type SlackIntakeStatus
} from '../../../shared/fork/slack-intake/slack-intake-status'
import type { SlackIntakeService } from './slack-intake-service'
import {
  clearSlackIntakeToken,
  hasSlackIntakeToken,
  saveSlackIntakeToken,
  slackIntakeTokenSealing
} from './slack-intake-token-store'
import { SlackWebApi, type SlackFetch } from './slack-web-api'

const USER_TOKEN = /^xoxp-[A-Za-z0-9-]{10,}$/

/** Settings, token and status operations behind both the desktop bridge and the runtime RPC methods. */
export function createSlackIntakeControl(deps: {
  userDataPath: string
  service: () => SlackIntakeService | null
  fetch?: SlackFetch
}): SlackIntakeControl {
  const { userDataPath } = deps

  const status = async (): Promise<SlackIntakeStatus> => {
    const [settings, state, saved, holidays] = await Promise.all([
      readSlackIntakeSettings(userDataPath),
      readSlackIntakeState(userDataPath),
      hasSlackIntakeToken(userDataPath),
      readSlackIntakeHolidayCache(userDataPath)
    ])
    const {
      handled: _handled,
      failures: _failures,
      archive: { byThread: _byThread, ...archive },
      ...visible
    } = state
    const service = deps.service()
    const poller = service?.pollerStatus() ?? 'not-started'
    return {
      settings,
      token: { saved, ...slackIntakeTokenSealing() },
      // Enabled here but idle: the profile's lock is held by another process.
      poller: settings.enabled && poller === 'idle' ? 'elsewhere' : poller,
      plan: slackIntakePollPlanStatus(settings, Date.now(), holidays),
      state: { ...visible, archive: { ...archive, folder: slackIntakeArchiveRoot(homedir()) } }
    }
  }

  const changed = async (): Promise<SlackIntakeStatus> => {
    deps.service()?.wake()
    return status()
  }

  return {
    status,
    configure: async (patch) => {
      const current = await readSlackIntakeSettings(userDataPath)
      await writeSlackIntakeSettings(userDataPath, applySlackIntakeSettingsPatch(current, patch))
      return changed()
    },
    setToken: async (token) => {
      const trimmed = token.trim()
      if (!USER_TOKEN.test(trimmed)) {
        throw new Error('Pass a Slack user token (xoxp-…).')
      }
      // Verify before saving; the token itself is never echoed back or logged.
      const auth = await new SlackWebApi(trimmed, deps.fetch).authTest()
      await saveSlackIntakeToken(userDataPath, trimmed)
      const current = await readSlackIntakeSettings(userDataPath)
      await writeSlackIntakeSettings(userDataPath, {
        ...current,
        ownerUserId: auth.userId,
        teamUrl: auth.teamUrl
      })
      return changed()
    },
    clearToken: async () => {
      await clearSlackIntakeToken(userDataPath)
      return changed()
    },
    pollNow: async () => {
      await deps.service()?.pollNow()
      return status()
    }
  }
}
