import { useSyncExternalStore } from 'react'
import {
  DEFAULT_SLACK_CARD_SETTINGS,
  type SlackCardSettings
} from '../../../../shared/fork/slack/slack-card-settings'

type Listener = () => void

// Null until main answers, so cards never flash rows the user turned off.
let current: SlackCardSettings | null = null
let started = false
const listeners = new Set<Listener>()

function publish(next: SlackCardSettings): void {
  current = next
  listeners.forEach((listener) => listener())
}

function start(): void {
  if (started) {
    return
  }
  started = true
  const api = window.orcaFork?.slack
  if (!api) {
    // The web client has no fork settings file; it shows the default.
    publish(DEFAULT_SLACK_CARD_SETTINGS)
    return
  }
  api.onCardSettingsChanged(publish)
  void api
    .getCardSettings()
    .then(publish)
    .catch(() => publish(DEFAULT_SLACK_CARD_SETTINGS))
}

function subscribe(listener: Listener): () => void {
  start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSlackCardSettings(): SlackCardSettings | null {
  return useSyncExternalStore(subscribe, () => current)
}

export async function updateSlackCardSettings(patch: Partial<SlackCardSettings>): Promise<void> {
  const api = window.orcaFork?.slack
  if (api) {
    publish(await api.updateCardSettings(patch))
  }
}

export function resetSlackCardSettingsForTests(): void {
  current = null
  started = false
  listeners.clear()
}
