import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import {
  normalizeSlackChannelKey,
  type SlackIntakeSettings
} from '../../../../shared/fork/slack-intake/slack-intake-settings'
import { useSlackIntakeText } from './slack-intake-text'

/** Default project and the channel -> project map; edits replace the whole map, as the CLI does. */
export function SlackIntakeProjectsRow({
  settings,
  busy,
  defaultProject,
  onDefaultProjectChange,
  configure
}: {
  settings: SlackIntakeSettings
  busy: boolean
  defaultProject: string
  onDefaultProjectChange: (value: string) => void
  configure: (patch: Record<string, unknown>) => void
}): React.JSX.Element {
  const text = useSlackIntakeText()
  const [channel, setChannel] = useState('')
  const [project, setProject] = useState('')
  const mappings = Object.entries(settings.channelProjects)
  return (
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
              onChange={(event) => onDefaultProjectChange(event.target.value)}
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
                    channelProjects: Object.fromEntries(mappings.filter(([other]) => other !== key))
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
                channelProjects: { ...settings.channelProjects, [key]: project.trim() }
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
  )
}
