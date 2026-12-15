import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

/** Desktop and Electron serve start the poller after provider maintenance, off the first window's path. */
export function scheduleForkSlackIntakeStart(
  runtime: OrcaRuntimeService,
  ready: Promise<void>,
  isQuitting: () => boolean
): void {
  void ready
    .then(async () => {
      if (isQuitting()) {
        return
      }
      const { startForkSlackIntake } = await import('./start-fork-slack-intake')
      startForkSlackIntake(runtime)
    })
    .catch((error: unknown) =>
      console.warn('[slack-intake] start failed:', error instanceof Error ? error.message : error)
    )
}
