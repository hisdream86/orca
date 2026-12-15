// Orcastra's identity: everything that must differ from the official Orca to run side by side.
export const FORK_APP_NAME = 'Orcastra'
export const FORK_APP_ID = 'com.hisdream86.orcastra'
/** Packaged userData folder under the OS app-data dir; the official app uses `orca`. */
export const FORK_USER_DATA_DIR_NAME = 'orcastra'
/** Shell command "Install CLI in PATH" creates; the bundled launcher stays `bin/orca`. */
export const FORK_CLI_COMMAND_NAME = 'orcastra'
export const FORK_URL_SCHEME = 'orcastra'

const FORK_URL_PREFIX = `${FORK_URL_SCHEME}:`

/** Routes `orcastra://…` through upstream's `orca://` parsers; other values pass through unchanged. */
export function toUpstreamOrcaUrl(value: string): string {
  return value.slice(0, FORK_URL_PREFIX.length).toLowerCase() === FORK_URL_PREFIX
    ? `orca:${value.slice(FORK_URL_PREFIX.length)}`
    : value
}
