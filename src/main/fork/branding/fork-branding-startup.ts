import { app } from 'electron'
import { join } from 'node:path'
import { FORK_USER_DATA_DIR_NAME, toUpstreamOrcaUrl } from '../../../shared/fork/branding/branding'
import { getMainE2EConfig } from '../../startup/testing/e2e-config'

/** Runs before userData is read and before index.ts registers its link handlers. */
export function applyForkBrandingStartup(isDev: boolean): void {
  configureForkUserDataPath(isDev)
  routeForkUrlScheme()
}

/** Packaged default profile is `<appData>/orcastra`, so the official Orca's `orca` profile and lock stay untouched. */
function configureForkUserDataPath(isDev: boolean): void {
  // Dev and E2E pin their own profiles; an explicit --user-data-dir always wins.
  if (isDev || !app.isPackaged || getMainE2EConfig().userDataDir) {
    return
  }
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return
  }
  app.setPath('userData', join(app.getPath('appData'), FORK_USER_DATA_DIR_NAME))
}

/** Upstream's parsers only know `orca:`; hand them `orcastra:` links rewritten, without editing index.ts. */
function routeForkUrlScheme(): void {
  process.argv = process.argv.map(toUpstreamOrcaUrl)
  // Registered before index.ts's listener, which then sees the rewritten URL and claims it.
  app.on('open-url', (event, url) => {
    const upstreamUrl = toUpstreamOrcaUrl(url)
    if (upstreamUrl !== url) {
      app.emit('open-url', event, upstreamUrl)
    }
  })
}
