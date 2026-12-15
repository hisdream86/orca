import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { activeSlackIntakeService, setActiveSlackIntakeService } from './slack-intake-active'
import { createSlackIntakeControl } from './slack-intake-control'
import { createSlackIntakeRuntimePort } from './slack-intake-runtime-port'
import { SlackIntakeService } from './slack-intake-service'

/** Slack mentions become Orca work inside the runtime, so a headless `orca serve` polls too. */
export function startForkSlackIntake(runtime: OrcaRuntimeService): void {
  if (activeSlackIntakeService()) {
    return
  }
  const environment = getAppEnvironment()
  const service = new SlackIntakeService({
    userDataPath: environment.getPath('userData'),
    port: createSlackIntakeRuntimePort(runtime)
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
