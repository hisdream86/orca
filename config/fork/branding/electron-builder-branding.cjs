// fork(branding): Orcastra's packaged identity, applied over upstream's electron-builder config.
// Keep these values in sync with src/shared/fork/branding/branding.ts.
const FORK_APP_ID = 'com.hisdream86.orcastra'
const FORK_PRODUCT_NAME = 'Orcastra'
const FORK_URL_SCHEME = 'orcastra'

/** @param {import('electron-builder').Configuration} config */
module.exports = function applyForkBranding(config) {
  return {
    ...config,
    appId: FORK_APP_ID,
    productName: FORK_PRODUCT_NAME,
    // A scheme of its own, so the official Orca keeps orca:// and the two never steal each other's links.
    protocols: [{ name: FORK_PRODUCT_NAME, schemes: [FORK_URL_SCHEME] }],
    // No app-update.yml in the bundle: nothing can point electron-updater at official releases.
    publish: null,
    dmg: { ...config.dmg, artifactName: 'orcastra-macos-${arch}.${ext}' }
  }
}
