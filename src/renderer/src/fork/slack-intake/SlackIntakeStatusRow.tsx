import { Button } from '@/components/ui/button'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { getIntlLocale } from '@/i18n/i18n'
import { openSlackThreadLink } from '@/fork/slack/slack-thread-link-open'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { useSlackIntakeText } from './slack-intake-text'

function time(ms: number | null, never: string): string {
  return ms === null ? never : new Date(ms).toLocaleString(getIntlLocale())
}

/** Poller state, last error and the recent mentions with their outcomes. */
export function SlackIntakeStatusRow({
  status,
  busy,
  error,
  onPollNow
}: {
  status: SlackIntakeStatus
  busy: boolean
  error: string | null
  onPollNow: () => void
}): React.JSX.Element {
  const text = useSlackIntakeText()
  return (
    <SettingsRow
      label={text('status')}
      description={text('statusLine', {
        poller: status.poller,
        lastPoll: time(status.state.lastPollAt, text('never'))
      })}
      alignTop
      control={
        <div className="flex w-80 max-w-full flex-col gap-2">
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy || !status.settings.enabled}
              onClick={onPollNow}
            >
              {text('pollNow')}
            </Button>
          </div>
          {status.state.lastError ? (
            <p className="text-xs text-destructive">
              {text('lastError', { error: status.state.lastError })}
            </p>
          ) : null}
          {status.state.recent.length === 0 ? (
            <p className="text-xs text-muted-foreground">{text('noRecent')}</p>
          ) : null}
          {status.state.recent.slice(0, 10).map((outcome) => (
            <div key={outcome.key} className="flex flex-col gap-0.5 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={outcome.action === 'failed' ? 'text-destructive' : 'text-foreground'}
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
  )
}
