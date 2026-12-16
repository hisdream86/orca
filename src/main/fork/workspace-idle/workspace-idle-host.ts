import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  WorkspaceIdleRecorder,
  workspaceIdleStatePath
} from '../../../shared/fork/workspace-idle/workspace-idle-recorder'

let recorder: WorkspaceIdleRecorder | null = null

/** One recorder per process, on this profile's userData: the desktop app's runtime or `orca serve`. */
export function forkWorkspaceIdleRecorder(): WorkspaceIdleRecorder {
  if (!recorder) {
    const environment = getAppEnvironment()
    const created = new WorkspaceIdleRecorder(
      workspaceIdleStatePath(environment.getPath('userData'))
    )
    recorder = created
    environment.onWillQuit(() => void created.flush().catch(() => undefined))
  }
  return recorder
}

export function setForkWorkspaceIdleRecorderForTests(next: WorkspaceIdleRecorder | null): void {
  recorder = next
}
