import { readFile, rm } from 'node:fs/promises'
import { getSecretStore, hasSecretStore } from '../../../shared/secure-storage/secret-store'
import {
  slackIntakeTokenPath,
  writeFileAtomic
} from '../../../shared/fork/slack-intake/slack-intake-files'
import type { SlackIntakeTokenStatus } from '../../../shared/fork/slack-intake/slack-intake-status'

/** The Slack user token, sealed with this host's secret store (OS keychain or host key); never plaintext. */

type TokenEnvelope = { format: 'sealed-v1'; payload: string }

export function slackIntakeTokenSealing(): Omit<SlackIntakeTokenStatus, 'saved'> {
  if (!hasSecretStore()) {
    return { sealing: 'none', sealingNote: 'This host has no secret store.' }
  }
  const store = getSecretStore()
  if (!store.isEncryptionAvailable()) {
    return { sealing: 'none', sealingNote: store.describeProtectionGap() }
  }
  const sealing = store.describeSealing?.()
  if (!sealing) {
    return { sealing: 'unknown', sealingNote: store.describeProtectionGap() }
  }
  if (sealing.kind === 'host-key') {
    return { sealing: 'host-key', sealingNote: sealing.warning }
  }
  return sealing.kind === 'none'
    ? { sealing: 'none', sealingNote: sealing.reason }
    : { sealing: 'os-keychain', sealingNote: null }
}

export async function saveSlackIntakeToken(userDataPath: string, token: string): Promise<void> {
  if (slackIntakeTokenSealing().sealing === 'none') {
    throw new Error('This host cannot seal secrets, so the Slack token was not saved.')
  }
  const store = getSecretStore()
  const sealed = store.encryptStringAsync
    ? await store.encryptStringAsync(token)
    : store.encryptString(token)
  const envelope: TokenEnvelope = { format: 'sealed-v1', payload: sealed.toString('base64') }
  await writeFileAtomic(slackIntakeTokenPath(userDataPath), JSON.stringify(envelope), 0o600)
}

export async function readSlackIntakeToken(userDataPath: string): Promise<string | null> {
  let envelope: TokenEnvelope
  try {
    envelope = JSON.parse(await readFile(slackIntakeTokenPath(userDataPath), 'utf8'))
  } catch {
    return null
  }
  if (envelope?.format !== 'sealed-v1' || typeof envelope.payload !== 'string') {
    return null
  }
  const store = getSecretStore()
  const cipher = Buffer.from(envelope.payload, 'base64')
  return store.decryptStringAsync ? store.decryptStringAsync(cipher) : store.decryptString(cipher)
}

export async function hasSlackIntakeToken(userDataPath: string): Promise<boolean> {
  try {
    await readFile(slackIntakeTokenPath(userDataPath))
    return true
  } catch {
    return false
  }
}

export async function clearSlackIntakeToken(userDataPath: string): Promise<void> {
  await rm(slackIntakeTokenPath(userDataPath), { force: true })
}
