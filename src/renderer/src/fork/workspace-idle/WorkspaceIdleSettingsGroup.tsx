import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import {
  SettingsRow,
  SettingsSwitchRow
} from '@/components/settings/form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '@/components/settings/search/settings-search'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  DEFAULT_WORKSPACE_IDLE_SETTINGS,
  validWorkspaceIdleSettings
} from '../../../../shared/fork/workspace-idle/workspace-idle-settings'
import { getWorkspaceIdleSearchEntry } from './workspace-idle-search'
import { useWorkspaceIdleText } from './workspace-idle-text'
import {
  updateWorkspaceIdleSettings,
  useWorkspaceIdleSettings
} from './workspace-idle-settings-client'

const SWATCHES = ['#3fb950', '#d29922', '#f0883e', '#f85149'] as const

/** Settings > Appearance group: on/off and the three day thresholds; desktop only. */
export function WorkspaceIdleSettingsGroup(): React.JSX.Element | null {
  const text = useWorkspaceIdleText()
  const query = useAppStoreKey('settingsSearchQuery')
  const settings = useWorkspaceIdleSettings()
  const entry = getWorkspaceIdleSearchEntry()
  const [drafts, setDrafts] = useState<string[]>(['', '', ''])
  const [error, setError] = useState<string | null>(null)
  const saved = settings?.thresholdsDays.join(',')

  useEffect(() => {
    if (saved) {
      setDrafts(saved.split(','))
    }
  }, [saved])

  if (!window.orcaFork?.workspaceIdle || !matchesSettingsSearch(query, [entry])) {
    return null
  }
  const report = (reason: unknown): void =>
    setError(reason instanceof Error ? reason.message : String(reason))
  const save = (input: number[]): void => {
    const thresholdsDays = validWorkspaceIdleSettings({ thresholdsDays: input }).thresholdsDays
    if (!thresholdsDays) {
      setError(text('thresholdsInvalid'))
      return
    }
    setError(null)
    void updateWorkspaceIdleSettings({ thresholdsDays }).catch(report)
  }
  const labels = [text('yellowLabel'), text('orangeLabel'), text('redLabel')]

  return (
    <SettingsGroup title={entry.title}>
      <SettingsSwitchRow
        label={text('enabledLabel')}
        description={entry.description}
        checked={settings?.enabled ?? true}
        disabled={!settings}
        onChange={(checked) => void updateWorkspaceIdleSettings({ enabled: checked }).catch(report)}
      />
      <SearchableSetting
        title={entry.title}
        description={entry.description}
        keywords={entry.keywords}
        id="fork-workspace-idle-thresholds"
      >
        <SettingsRow
          label={text('thresholdsLabel')}
          description={text('thresholdsDescription')}
          alignTop
          control={
            <form
              className="flex w-80 max-w-full flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                save(drafts.map(Number))
              }}
            >
              <div className="flex items-center gap-2">
                {labels.map((label, index) => (
                  <label key={label} className="flex items-center gap-1 text-xs">
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: SWATCHES[index + 1] }}
                    />
                    <span className="sr-only">{label}</span>
                    <Input
                      value={drafts[index]}
                      onChange={(event) =>
                        setDrafts(drafts.map((d, i) => (i === index ? event.target.value : d)))
                      }
                      aria-label={label}
                      inputMode="decimal"
                      density="compact"
                      disabled={!settings?.enabled}
                      className="w-14"
                    />
                  </label>
                ))}
                <Button type="submit" variant="outline" size="xs" disabled={!settings?.enabled}>
                  {text('save')}
                </Button>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="self-start"
                disabled={!settings?.enabled}
                onClick={() => save(DEFAULT_WORKSPACE_IDLE_SETTINGS.thresholdsDays)}
              >
                {text('reset')}
              </Button>
              {error ? <p className="text-xs text-destructive">{error}</p> : null}
            </form>
          }
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
