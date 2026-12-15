import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SlackIcon } from '@/components/icons/SlackIcon'
import type { Worktree } from '../../../../shared/worktree/types'
import { openSlackReferenceEditor } from './slack-workspace-actions'
import { useSlackText } from './slack-text'

/** Workspace context menu item; opens the details dialog with the Slack thread form open. */
export function AddSlackThreadMenuItem({
  worktree,
  disabled
}: {
  worktree: Worktree
  disabled: boolean
}): React.JSX.Element {
  const text = useSlackText()
  return (
    <DropdownMenuItem
      onSelect={() => openSlackReferenceEditor(worktree, 'slack')}
      disabled={disabled}
    >
      <SlackIcon className="size-3.5" />
      {text('addThreadMenu')}
    </DropdownMenuItem>
  )
}
