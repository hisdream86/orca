import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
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
  normalizeSlackTeamHost,
  normalizeSlackTeamId,
  type SlackTeamIds
} from '../../../../shared/fork/slack/slack-thread-url'
import { getSlackTeamIdsSearchEntry } from './slack-team-ids-search'
import { useSlackText } from './slack-text'
import { updateSlackCardSettings, useSlackCardSettings } from './slack-card-settings-client'

/** Settings > Browser group for Slack host -> team ID; desktop only (web clients have no Slack app). */
export function SlackTeamIdsSettingsGroup(): React.JSX.Element | null {
  const text = useSlackText()
  const query = useAppStoreKey('settingsSearchQuery')
  const api = window.orcaFork?.slack
  const entry = getSlackTeamIdsSearchEntry()
  const [teamIds, setTeamIds] = useState<SlackTeamIds>({})
  const [hostDraft, setHostDraft] = useState('')
  const [teamDraft, setTeamDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const cardSettings = useSlackCardSettings()

  useEffect(() => {
    let disposed = false
    void api
      ?.getTeamIds()
      .then((saved) => !disposed && setTeamIds(saved))
      .catch(() => undefined)
    return () => {
      disposed = true
    }
  }, [api])

  if (!api || !matchesSettingsSearch(query, [entry])) {
    return null
  }
  const save = (next: SlackTeamIds): void => {
    void api
      .setTeamIds(next)
      .then(setTeamIds)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
  }
  const add = (): void => {
    const host = normalizeSlackTeamHost(hostDraft)
    const team = normalizeSlackTeamId(teamDraft)
    if (!host || !team) {
      setError(text(host ? 'invalidTeam' : 'invalidHost'))
      return
    }
    save({ ...teamIds, [host]: team })
    setHostDraft('')
    setTeamDraft('')
    setError(null)
  }
  const remove = (host: string): void => {
    save(Object.fromEntries(Object.entries(teamIds).filter(([key]) => key !== host)))
  }

  return (
    <SettingsGroup>
      <SettingsSwitchRow
        label={text('cardRowsTitle')}
        description={text('cardRowsDescription')}
        checked={cardSettings?.showThreadsOnCards ?? true}
        disabled={!cardSettings}
        onChange={(checked) =>
          void updateSlackCardSettings({ showThreadsOnCards: checked }).catch((reason) =>
            setError(reason instanceof Error ? reason.message : String(reason))
          )
        }
      />
      <SearchableSetting
        title={entry.title}
        description={entry.description}
        keywords={entry.keywords}
        id="fork-slack-team-ids"
      >
        <SettingsRow
          label={entry.title}
          description={entry.description}
          alignTop
          control={
            <div className="flex w-80 max-w-full flex-col gap-2">
              {Object.entries(teamIds).map(([host, team]) => (
                <div key={host} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{host}</span>
                  <span className="font-mono text-muted-foreground">{team}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={text('removeHost', { host })}
                    onClick={() => remove(host)}
                  >
                    <X className="size-3" />
                  </Button>
                </div>
              ))}
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  add()
                }}
              >
                <Input
                  value={hostDraft}
                  onChange={(event) => setHostDraft(event.target.value)}
                  placeholder={text('hostPlaceholder')}
                  aria-label={text('hostLabel')}
                  density="compact"
                  className="flex-1"
                />
                <Input
                  value={teamDraft}
                  onChange={(event) => setTeamDraft(event.target.value)}
                  placeholder={text('teamPlaceholder')}
                  aria-label={text('teamLabel')}
                  variant="code"
                  density="compact"
                  className="w-28"
                />
                <Button type="submit" variant="outline" size="xs">
                  {text('add')}
                </Button>
              </form>
              {error ? <p className="text-xs text-destructive">{error}</p> : null}
            </div>
          }
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
