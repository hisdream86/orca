import { contextBridge } from 'electron'
import type { OrcaForkApi } from '../../../shared/fork/core/orca-fork-api'
import { forkSlackBridge } from '../slack/fork-slack-bridge'
import { forkSlackIntakeBridge } from '../slack-intake/fork-slack-intake-bridge'

/** The only place `window.orcaFork` is exposed; exposeInMainWorld cannot be called twice for one key. */
const orcaFork: OrcaForkApi = {
  slack: forkSlackBridge,
  slackIntake: forkSlackIntakeBridge
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('orcaFork', orcaFork)
  } catch (error) {
    console.error(error)
  }
} else {
  window.orcaFork = orcaFork
}
