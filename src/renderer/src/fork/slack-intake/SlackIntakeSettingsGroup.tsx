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
import type { SettingsHostScope } from '@/components/settings/host-scope/settings-host-scope'
import { useSettingsHostLabel } from '@/components/settings/host-scope/use-host-setting'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { errorMessage } from '../../../../shared/errors/error-message'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { getSlackIntakeSearchEntry } from './slack-intake-search'
import { useSlackIntakeText } from './slack-intake-text'
import { isSlackIntakeMissingOnHost, slackIntakeHostClient } from './slack-intake-host-client'
import { useSlackIntakeHostScope } from './slack-intake-host-scope'
import { SlackIntakeProjectsRow } from './SlackIntakeProjectsRow'
import { SlackIntakeStatusRow } from './SlackIntakeStatusRow'

type Entry = ReturnType<typeof getSlackIntakeSearchEntry>

type Drafts = {
  interval: string
  maxAge: string
  defaultProject: string
  agent: string
  exclude: string
}

const EMPTY_DRAFTS: Drafts = {
  interval: '',
  maxAge: '',
  defaultProject: '',
  agent: '',
  exclude: ''
}

function draftsOf(status: SlackIntakeStatus): Drafts {
  return {
    interval: String(status.settings.pollIntervalSeconds),
    maxAge: String(status.settings.maxAgeHours),
    defaultProject: status.settings.defaultProject ?? '',
    agent: status.settings.agent,
    exclude: status.settings.excludeUserIds.join(', ')
  }
}

/** Settings > Automations group for the Slack intake of the host picked in Settings (desktop only). */
export function SlackIntakeSettingsGroup(): React.JSX.Element | null {
  const scope = useSlackIntakeHostScope()
  const query = useAppStoreKey('settingsSearchQuery')
  const entry = getSlackIntakeSearchEntry()
  if (!scope || isWebClientLocation() || !matchesSettingsSearch(query, [entry])) {
    return null
  }
  // A new host starts from scratch, so one host's status or drafts never show (or save) on another.
  return (
    <SlackIntakeHostGroup
      key={runtimeTargetEnvironmentId(scope.target) ?? 'local'}
      scope={scope}
      entry={entry}
    />
  )
}

function SlackIntakeHostGroup({
  scope,
  entry
}: {
  scope: SettingsHostScope
  entry: Entry
}): React.JSX.Element {
  const text = useSlackIntakeText()
  const host = useSettingsHostLabel(scope.target)
  const [client] = useState(() => slackIntakeHostClient(scope.target))
  // `missing`: the host's runtime has no Slack intake methods (not an Orcastra build).
  const [load, setLoad] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading')
  const [status, setStatus] = useState<SlackIntakeStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  const [drafts, setDrafts] = useState<Drafts>(EMPTY_DRAFTS)
  const draft = (key: keyof Drafts) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value
    setDrafts((current) => ({ ...current, [key]: value }))
  }

  const run = (action: () => Promise<SlackIntakeStatus>): void => {
    setBusy(true)
    setError(null)
    void action()
      .then((next) => {
        setStatus(next)
        setDrafts(draftsOf(next))
      })
      .catch((reason) => setError(errorMessage(reason)))
      .finally(() => setBusy(false))
  }

  useEffect(() => {
    if (!scope.available) {
      return
    }
    let disposed = false
    let loaded = false
    let stop = (): void => undefined
    const read = (background: boolean): void => {
      void client.status({ background }).then(
        (next) => {
          if (disposed) {
            return
          }
          setStatus(next)
          // Drafts fill once; later refreshes must not overwrite what the owner is typing.
          if (!loaded) {
            loaded = true
            setDrafts(draftsOf(next))
            setError(null)
          }
          setLoad('ready')
        },
        (reason: unknown) => {
          if (disposed || loaded) {
            return
          }
          const missing = isSlackIntakeMissingOnHost(reason)
          setLoad(missing ? 'missing' : 'failed')
          setError(errorMessage(reason))
          if (missing) {
            stop()
          }
        }
      )
    }
    read(false)
    // The poller records outcomes in the background; refresh the status while visible.
    stop = installWindowVisibilityInterval({ intervalMs: 15_000, run: () => read(true) })
    return () => {
      disposed = true
      stop()
    }
  }, [client, scope.available])

  const hostBadge = (
    <span
      data-slack-intake-host=""
      className="inline-flex shrink-0 items-center rounded-full border border-border/40 bg-muted/30 px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground"
    >
      {text('editingHost', { host })}
    </span>
  )

  // A host that left the catalog is never read, and this computer never stands in for it.
  const shown = scope.available ? load : 'failed'
  if (shown !== 'ready' || !status) {
    const note =
      shown === 'missing'
        ? text('hostMissing', { host })
        : shown === 'failed'
          ? text('hostReadFailed', { host })
          : text('loading')
    return (
      <SettingsGroup title={entry.title} description={entry.description} action={hostBadge}>
        <SearchableSetting
          title={entry.title}
          description={entry.description}
          keywords={entry.keywords}
          id="fork-slack-intake"
        >
          <div data-settings-row="" className="flex flex-col gap-1 py-3">
            <p className="text-xs text-muted-foreground">{note}</p>
            {shown === 'failed' && error ? (
              <p className="text-xs text-destructive">{error}</p>
            ) : null}
          </div>
        </SearchableSetting>
      </SettingsGroup>
    )
  }

  const settings = status.settings
  const configure = (patch: Record<string, unknown>): void => run(() => client.configure(patch))

  return (
    <SettingsGroup title={entry.title} description={entry.description} action={hostBadge}>
      <SearchableSetting
        title={entry.title}
        description={entry.description}
        keywords={entry.keywords}
        id="fork-slack-intake"
      >
        <SettingsSwitchRow
          label={text('enabled')}
          description={text('enabledDescription')}
          checked={settings.enabled}
          disabled={busy}
          onChange={() => configure({ enabled: !settings.enabled })}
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
                run(() => client.setToken(value))
              }}
            >
              <p className="text-xs text-muted-foreground">
                {status.token.saved
                  ? text('tokenSaved', { owner: settings.ownerUserId ?? '?' })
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
                {status.token.saved ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    onClick={() => run(() => client.clearToken())}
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
                  pollIntervalSeconds: Number(drafts.interval),
                  maxAgeHours: Number(drafts.maxAge)
                })
              }}
            >
              <Input
                inputMode="numeric"
                value={drafts.interval}
                onChange={draft('interval')}
                aria-label={text('intervalLabel')}
                density="compact"
                className="w-16"
              />
              <Input
                inputMode="numeric"
                value={drafts.maxAge}
                onChange={draft('maxAge')}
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
        <SlackIntakeProjectsRow
          settings={settings}
          busy={busy}
          defaultProject={drafts.defaultProject}
          onDefaultProjectChange={(value) =>
            setDrafts((current) => ({ ...current, defaultProject: value }))
          }
          configure={configure}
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
                  agent: drafts.agent.trim(),
                  excludeUserIds: drafts.exclude
                    .split(',')
                    .map((id) => id.trim())
                    .filter(Boolean)
                })
              }}
            >
              <Input
                value={drafts.agent}
                onChange={draft('agent')}
                aria-label={text('agentLabel')}
                variant="code"
                density="compact"
                className="w-24"
              />
              <Input
                value={drafts.exclude}
                onChange={draft('exclude')}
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
        <SlackIntakeStatusRow
          status={status}
          busy={busy}
          error={error}
          onPollNow={() => run(() => client.pollNow())}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
