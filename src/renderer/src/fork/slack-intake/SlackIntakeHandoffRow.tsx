import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  SettingsRow,
  SettingsSwitchRow
} from '@/components/settings/form-controls/SettingsFormControls'
import {
  SLACK_INTAKE_KINDS,
  type SlackIntakeKind,
  type SlackIntakeSettings
} from '../../../../shared/fork/slack-intake/slack-intake-settings'
import { useSlackIntakeText } from './slack-intake-text'

const KIND_LABEL = {
  mention: 'kindMention',
  'thread-reply': 'kindThreadReply',
  dm: 'kindDm'
} as const satisfies Record<SlackIntakeKind, string>

/** The bot every new message goes to, and which kinds are detected. */
export function SlackIntakeHandoffRow({
  settings,
  busy,
  bot,
  onBotChange,
  configure
}: {
  settings: SlackIntakeSettings
  busy: boolean
  bot: string
  onBotChange: (value: string) => void
  configure: (patch: Record<string, unknown>) => void
}): React.JSX.Element {
  const text = useSlackIntakeText()
  return (
    <>
      <SettingsRow
        label={text('handoffBot')}
        description={text('handoffBotDescription')}
        control={
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              configure({ handoffBot: bot.trim() })
            }}
          >
            <Input
              value={bot}
              onChange={(event) => onBotChange(event.target.value)}
              aria-label={text('handoffBotLabel')}
              density="compact"
              className="w-40"
            />
            <Button type="submit" variant="outline" size="xs" disabled={busy || !bot.trim()}>
              {text('save')}
            </Button>
          </form>
        }
      />
      {SLACK_INTAKE_KINDS.map((kind) => {
        const on = settings.kinds.includes(kind)
        return (
          <SettingsSwitchRow
            key={kind}
            label={text(KIND_LABEL[kind])}
            description={text(`${KIND_LABEL[kind]}Description`)}
            checked={on}
            disabled={busy}
            onChange={() =>
              configure({
                kinds: on
                  ? settings.kinds.filter((other) => other !== kind)
                  : [...settings.kinds, kind]
              })
            }
          />
        )
      })}
    </>
  )
}
