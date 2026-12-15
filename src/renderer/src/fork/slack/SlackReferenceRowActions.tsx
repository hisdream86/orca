import type React from 'react'
import { Copy, Pencil, Unlink } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { WorktreeCardRowActionsMenu } from '@/components/sidebar/workspace-card/surface/WorktreeCardRowActionsMenu'
import type { WorkspaceAttachment, Worktree } from '../../../../shared/worktree/types'
import { openSlackReferenceEditor, unlinkSlackReference } from './slack-workspace-actions'
import { useSlackText } from './slack-text'

/** Replaces upstream's task row menu for Slack threads: no Orca browser, plus label and unlink. */
export function SlackReferenceRowActions({
  item,
  url,
  workspace,
  editable,
  onCopyLink,
  onOpenChange
}: {
  item: WorkspaceAttachment
  url?: string
  workspace: Worktree
  /** False where the hover cannot edit links, such as an affiliate list. */
  editable: boolean
  onCopyLink?: (url: string) => void
  onOpenChange: (open: boolean) => void
}): React.JSX.Element | null {
  const text = useSlackText()
  if (!url && !editable) {
    return null
  }
  return (
    <WorktreeCardRowActionsMenu label={text('moreActions')} onOpenChange={onOpenChange}>
      {url && onCopyLink ? (
        <DropdownMenuItem onClick={() => onCopyLink(url)}>
          <Copy className="size-3.5" />
          {text('copyLink')}
        </DropdownMenuItem>
      ) : null}
      {editable ? (
        <>
          <DropdownMenuItem onClick={() => openSlackReferenceEditor(workspace, 'links')}>
            <Pencil className="size-3.5" />
            {text('editLabelMenu')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void unlinkSlackReference(workspace, item)}>
            <Unlink className="size-3.5" />
            {text('unlink')}
          </DropdownMenuItem>
        </>
      ) : null}
    </WorktreeCardRowActionsMenu>
  )
}

/** Spread after upstream's `actions` prop: a Slack row's menu replaces the task menu. */
export function slackRowActionsOverride({
  item,
  url,
  workspace,
  editable,
  taskMenu
}: {
  item: WorkspaceAttachment
  url?: string
  workspace: Worktree
  editable: boolean
  taskMenu?: {
    actions: { onCopyLink?: (url: string) => void }
    onOpenChange: (open: boolean) => void
  }
}): { actions?: React.ReactNode } {
  if (item.provider !== 'slack' || !taskMenu) {
    return {}
  }
  return {
    actions: (
      <SlackReferenceRowActions
        item={item}
        url={url}
        workspace={workspace}
        editable={editable}
        onCopyLink={taskMenu.actions.onCopyLink}
        onOpenChange={taskMenu.onOpenChange}
      />
    )
  }
}
