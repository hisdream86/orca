import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { workspaceIdleText } from './workspace-idle-text'

export function getWorkspaceIdleSearchEntry(): SettingsSearchEntry {
  return {
    title: workspaceIdleText('settingsTitle'),
    description: workspaceIdleText('settingsDescription'),
    keywords: workspaceIdleText('settingsKeywords')
      .split(',')
      .map((keyword) => keyword.trim())
  }
}
