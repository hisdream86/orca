import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { slackText } from './slack-text'

export function getSlackTeamIdsSearchEntry(): SettingsSearchEntry {
  return {
    title: slackText('settingsTitle'),
    description: slackText('settingsDescription'),
    keywords: slackText('settingsKeywords')
      .split(',')
      .map((keyword) => keyword.trim())
  }
}
