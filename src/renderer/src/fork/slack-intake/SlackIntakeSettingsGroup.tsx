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
import { getIntlLocale } from '@/i18n/i18n'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { openSlackThreadLink } from '@/fork/slack/slack-thread-link-open'
import { normalizeSlackChannelKey } from '../../../../shared/fork/slack-intake/slack-intake-settings'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { getSlackIntakeSearchEntry } from './slack-intake-search'
import { useSlackIntakeText } from './slack-intake-text'

function time(ms: number | null, never: string): string {
  return ms === null ? never : new Date(ms).toLocaleString(getIntlLocale())
}

/** Settings > Automations group for the Slack intake poller of this computer's runtime; desktop only. */
export function SlackIntakeSettingsGroup(): React.JSX.Element | null {
  const text = useSlackIntakeText()
  const query = useAppStoreKey('settingsSearchQuery')
  const api = window.orcaFork?.slackIntake
  const entry = getSlackIntakeSearchEntry()
  const [status, setStatus] = useState<SlackIntakeStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  const [intervalDraft, setIntervalDraft] = useState('')
  const [maxAge, setMaxAge] = useState('')
  const [defaultProject, setDefaultProject] = useState('')
  const [agent, setAgent] = useState('')
  const [exclude, setExclude] = useState('')
  const [channel, setChannel] = useState('')
  const [project, setProject] = useState('')

  const show = (next: SlackIntakeStatus): void => {
    setStatus(next)
    setIntervalDraft(String(next.settings.pollIntervalSeconds))
    setMaxAge(String(next.settings.maxAgeHours))
    setDefaultProject(next.settings.defaultProject ?? '')
    setAgent(next.settings.agent)
    setExclude(next.settings.excludeUserIds.join(', '))
  }

  const run = (action: () => Promise<SlackIntakeStatus>): void => {
    setBusy(true)
    setError(null)
    void action()
      .then(show)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setBusy(false))
  }

  useEffect(() => {
    if (!api) {
      return
    }
    let disposed = false
    void api
      .status()
      .then((next) => {
        if (disposed) {
          return
        }
        setStatus(next)
        setIntervalDraft(String(next.settings.pollIntervalSeconds))
        setMaxAge(String(next.settings.maxAgeHours))
        setDefaultProject(next.settings.defaultProject ?? '')
        setAgent(next.settings.agent)
        setExclude(next.settings.excludeUserIds.join(', '))
      })
      .catch(() => undefined)
    // The poller records outcomes in the background; refresh the status (not the drafts) while visible.
    const stop = installWindowVisibilityInterval({
      intervalMs: 15_000,
      run: () => {
        void api
          .status()
          .then((next) => !disposed && setStatus(next))
          .catch(() => undefined)
      }
    })
    return () => {
      disposed = true
      stop()
    }
  }, [api])

  if (!api || !matchesSettingsSearch(query, [entry])) {
    return null
  }
  const settings = status?.settings
  const configure = (patch: Record<string, unknown>): void => run(() => api.configure(patch))
  const mappings = Object.entries(settings?.channelProjects ?? {})

  return (
    <SettingsGroup title={entry.title} description={entry.description}>
      <SearchableSetting
        title={entry.title}
        description={entry.description}
        keywords={entry.keywords}
        id="fork-slack-intake"
      >
        <SettingsSwitchRow
          label={text('enabled')}
          description={text('enabledDescription')}
          checked={settings?.enabled === true}
          disabled={!status || busy}
          onChange={() => configure({ enabled: !settings?.enabled })}
        />
        <SettingsRow
          label={text('token')}
          description={text('tokenDescription')}
          alignTop
          control={
            <form
              className="flex w-80 max-w-full flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const value = token
                setToken('')
                run(() => api.setToken(value))
              }}
            >
              <p className="text-xs text-muted-foreground">
                {status?.token.saved
                  ? text('tokenSaved', { owner: settings?.ownerUserId ?? '?' })
                  : text('tokenNotSaved')}
              </p>
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder={text('tokenPlaceholder')}
                  aria-label={text('token')}
                  variant="code"
                  density="compact"
                  className="flex-1"
                />
                <Button type="submit" variant="outline" size="xs" disabled={busy || !token}>
                  {text('save')}
                </Button>
                {status?.token.saved ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    onClick={() => run(() => api.clearToken())}
                  >
                    {text('clear')}
                  </Button>
                ) : null}
              </div>
            </form>
          }
        />
        <SettingsRow
          label={text('polling')}
          description={text('pollingDescription')}
          control={
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                configure({
                  pollIntervalSeconds: Number(intervalDraft),
                  maxAgeHours: Number(maxAge)
                })
              }}
            >
              <Input
                inputMode="numeric"
                value={intervalDraft}
                onChange={(event) => setIntervalDraft(event.target.value)}
                aria-label={text('intervalLabel')}
                density="compact"
                className="w-16"
              />
              <Input
                inputMode="numeric"
                value={maxAge}
                onChange={(event) => setMaxAge(event.target.value)}
                aria-label={text('maxAgeLabel')}
                density="compact"
                className="w-16"
              />
              <Button type="submit" variant="outline" size="xs" disabled={busy}>
                {text('save')}
              </Button>
            </form>
          }
        />
        <SettingsRow
          label={text('projects')}
          description={text('projectsDescription')}
          alignTop
          control={
            <div className="flex w-80 max-w-full flex-col gap-2">
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  configure({ defaultProject: defaultProject.trim() || null })
                }}
              >
                <Input
                  value={defaultProject}
                  onChange={(event) => setDefaultProject(event.target.value)}
                  placeholder={text('defaultProjectPlaceholder')}
                  density="compact"
                  className="flex-1"
                />
                <Button type="submit" variant="outline" size="xs" disabled={busy}>
                  {text('save')}
                </Button>
              </form>
              {mappings.map(([key, value]) => (
                <div key={key} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{key}</span>
                  <span className="truncate text-muted-foreground">{value}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={text('removeMapping', { channel: key })}
                    onClick={() =>
                      configure({
                        channelProjects: Object.fromEntries(
                          mappings.filter(([other]) => other !== key)
                        )
                      })
                    }
                  >
                    <X className="size-3" />
                  </Button>
                </div>
              ))}
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  const key = normalizeSlackChannelKey(channel)
                  if (!key || !project.trim()) {
                    return
                  }
                  configure({
                    channelProjects: { ...settings?.channelProjects, [key]: project.trim() }
                  })
                  setChannel('')
                  setProject('')
                }}
              >
                <Input
                  value={channel}
                  onChange={(event) => setChannel(event.target.value)}
                  placeholder={text('channelPlaceholder')}
                  density="compact"
                  className="flex-1"
                />
                <Input
                  value={project}
                  onChange={(event) => setProject(event.target.value)}
                  placeholder={text('projectPlaceholder')}
                  density="compact"
                  className="w-28"
                />
                <Button type="submit" variant="outline" size="xs" disabled={busy}>
                  {text('add')}
                </Button>
              </form>
            </div>
          }
        />
        <SettingsRow
          label={text('agent')}
          description={text('agentDescription')}
          control={
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                configure({
                  agent: agent.trim(),
                  excludeUserIds: exclude
                    .split(',')
                    .map((id) => id.trim())
                    .filter(Boolean)
                })
              }}
            >
              <Input
                value={agent}
                onChange={(event) => setAgent(event.target.value)}
                aria-label={text('agentLabel')}
                variant="code"
                density="compact"
                className="w-24"
              />
              <Input
                value={exclude}
                onChange={(event) => setExclude(event.target.value)}
                aria-label={text('excludeLabel')}
                variant="code"
                density="compact"
                className="w-40"
              />
              <Button type="submit" variant="outline" size="xs" disabled={busy}>
                {text('save')}
              </Button>
            </form>
          }
        />
        <SettingsRow
          label={text('status')}
          description={text('statusLine', {
            poller: status?.poller ?? '…',
            lastPoll: time(status?.state.lastPollAt ?? null, text('never'))
          })}
          alignTop
          control={
            <div className="flex w-80 max-w-full flex-col gap-2">
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy || !settings?.enabled}
                  onClick={() => run(() => api.pollNow())}
                >
                  {text('pollNow')}
                </Button>
              </div>
              {status?.state.lastError ? (
                <p className="text-xs text-destructive">
                  {text('lastError', { error: status.state.lastError })}
                </p>
              ) : null}
              {status && status.state.recent.length === 0 ? (
                <p className="text-xs text-muted-foreground">{text('noRecent')}</p>
              ) : null}
              {status?.state.recent.slice(0, 10).map((outcome) => (
                <div key={outcome.key} className="flex flex-col gap-0.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        outcome.action === 'failed' ? 'text-destructive' : 'text-foreground'
                      }
                    >
                      {outcome.action}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {outcome.channelName ? `#${outcome.channelName}` : outcome.channelId}
                      {outcome.summary ? ` · ${outcome.summary}` : ''}
                    </span>
                    {outcome.threadUrl || outcome.permalink ? (
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        onClick={() =>
                          void openSlackThreadLink(outcome.threadUrl ?? outcome.permalink ?? '')
                        }
                      >
                        {text('openThread')}
                      </Button>
                    ) : null}
                  </div>
                  <span className="truncate text-muted-foreground">{outcome.detail}</span>
                </div>
              ))}
              {error ? <p className="text-xs text-destructive">{error}</p> : null}
            </div>
          }
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
