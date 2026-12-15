import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { slackIntakeText } from './slack-intake-text'

export function getSlackIntakeSearchEntry(): SettingsSearchEntry {
  return {
    title: slackIntakeText('title'),
    description: slackIntakeText('description'),
    keywords: slackIntakeText('keywords')
      .split(',')
      .map((keyword) => keyword.trim())
  }
}
