import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { useIntlLocale } from '@/i18n/use-translate'
import {
  slackIntakePlanLines,
  type SlackIntakeStatus
} from '../../../../shared/fork/slack-intake/slack-intake-status'
import { useSlackIntakeText } from './slack-intake-text'

/** The interval now and why, the schedule and the holiday cache; edited with the CLI. */
export function SlackIntakeScheduleRow({
  status
}: {
  status: SlackIntakeStatus
}): React.JSX.Element {
  const text = useSlackIntakeText()
  const locale = useIntlLocale()
  let lines: string[]
  try {
    lines = slackIntakePlanLines(status, (ms) => new Date(ms).toLocaleString(locale))
  } catch {
    // A server on another Orcastra build may send another plan shape; never break Settings.
    lines = slackIntakePlanLines({ settings: status.settings }, String)
  }
  return (
    <SettingsRow
      label={text('schedule')}
      description={text(status.settings.schedule ? 'scheduleDescription' : 'scheduleOff')}
      alignTop
      control={
        <div className="flex w-80 max-w-full flex-col gap-1 text-xs text-muted-foreground">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      }
    />
  )
}
