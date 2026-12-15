import type { BrowserWindow } from 'electron'
import type { ReleaseBuild } from '../../../shared/updater/release-channel'
import { UpdaterSetup, type UpdaterSetupOptions } from '../../updater/lifecycle/updater-setup'
import type { ElectronAutoUpdater } from '../../updater/electron-updater-loader'

/** Orcastra never checks, downloads or installs official Orca releases; it reports like an unpackaged build. */
export class ForkUpdaterSetup extends UpdaterSetup {
  override setupAutoUpdater(mainWindow: BrowserWindow | null, opts?: UpdaterSetupOptions): void {
    this.getMainWindow = opts?.getMainWindow ?? (mainWindow ? () => mainWindow : this.getMainWindow)
  }

  override checkForUpdates(): void {}

  override checkForUpdatesFromMenu(): void {
    this.sendStatus({ state: 'not-available', userInitiated: true })
  }

  override downloadUpdate(): void {}

  override applyAutomaticUpdatesSetting(): void {}

  override async listAvailableReleaseBuilds(): Promise<ReleaseBuild[]> {
    return []
  }

  // Fail closed: any path this class misses must never reach the official update feed.
  protected override getAutoUpdater(): ElectronAutoUpdater {
    throw new Error('Updates are disabled in Orcastra builds')
  }
}
