import { homedir } from 'node:os'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { slackIntakeArchiveRoot } from '../../../shared/fork/slack-intake/slack-intake-archive'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { activeSlackIntakeService, setActiveSlackIntakeService } from './slack-intake-active'
import { createSlackIntakeControl } from './slack-intake-control'
import { createSlackIntakeBotPort } from './slack-intake-bot-port'
import { createSlackIntakeChatArchivePort } from './slack-intake-chat-archive-port'
import { SlackIntakeService } from './slack-intake-service'

/** Slack messages for the owner go to a bot on this runtime, so a headless `orca serve` polls too. */
export function startForkSlackIntake(runtime: OrcaRuntimeService): void {
  if (activeSlackIntakeService()) {
    return
  }
  const environment = getAppEnvironment()
  const service = new SlackIntakeService({
    userDataPath: environment.getPath('userData'),
    port: createSlackIntakeBotPort(runtime),
    archive: {
      port: createSlackIntakeChatArchivePort(runtime),
      root: slackIntakeArchiveRoot(homedir())
    }
  })
  setActiveSlackIntakeService(service)
  // Electron will-quit, or SIGTERM/SIGINT on orcad: stop polling and release the profile lock.
  environment.onWillQuit(stopForkSlackIntake)
  service.start()
}

export function stopForkSlackIntake(): void {
  activeSlackIntakeService()?.stop()
  setActiveSlackIntakeService(null)
}

export function forkSlackIntakeControl(userDataPath = getAppEnvironment().getPath('userData')) {
  return createSlackIntakeControl({ userDataPath, service: activeSlackIntakeService })
}
