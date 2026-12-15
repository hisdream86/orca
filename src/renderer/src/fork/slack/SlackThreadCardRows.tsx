import React, { useState } from 'react'
import { toast } from 'sonner'
import { Copy, Pencil, Unlink } from 'lucide-react'
import { SlackIcon } from '@/components/icons/SlackIcon'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { WorktreeCardRowActionsMenu } from '@/components/sidebar/workspace-card/surface/WorktreeCardRowActionsMenu'
import { cn } from '@/lib/class-names'
import { WORKTREE_NATIVE_CONTEXT_MENU_ATTR } from '@/components/sidebar/workspace-actions/context-menu/worktree-context-menu-policy'
import type { WorkspaceAttachment, Worktree } from '../../../../shared/worktree/types'
import { getReadonlyWorkspaceAttachments } from '../../../../shared/workspace-attachments/workspace-attachments'
import { getWorkspaceAttachmentKey } from '../../../../shared/workspace-attachments/workspace-attachment-normalization'
import {
  isSlackReference,
  openSlackReferenceEditor,
  slackReferenceDisplayLabel,
  unlinkSlackReference
} from './slack-workspace-actions'
import { openSlackThreadLink } from './slack-thread-link-open'
import { useSlackCardSettings } from './slack-card-settings-client'
import { slackText, useSlackText } from './slack-text'

export const SLACK_CARD_ROW_LIMIT = 3

const stopBubble = (event: React.SyntheticEvent): void => event.stopPropagation()

/** Collapsed, a list longer than the limit keeps limit - 1 rows so "+N more" takes the last slot. */
export function visibleSlackCardRows<T>(
  items: readonly T[],
  expanded: boolean
): { visible: readonly T[]; hiddenCount: number } {
  if (expanded || items.length <= SLACK_CARD_ROW_LIMIT) {
    return { visible: items, hiddenCount: 0 }
  }
  const visible = items.slice(0, SLACK_CARD_ROW_LIMIT - 1)
  return { visible, hiddenCount: items.length - visible.length }
}

/** Linked Slack threads as rows after the card's agent rows; off in the fork's Slack settings. */
export function SlackThreadCardRows({
  workspace,
  className
}: {
  workspace: Worktree
  className?: string
}): React.JSX.Element | null {
  const text = useSlackText()
  const settings = useSlackCardSettings()
  const [expanded, setExpanded] = useState(false)
  const items = getReadonlyWorkspaceAttachments(workspace).filter(isSlackReference)
  if (!settings?.showThreadsOnCards || items.length === 0) {
    return null
  }
  const { visible, hiddenCount } = visibleSlackCardRows(items, expanded)
  return (
    <div
      className={cn('flex min-w-0 flex-col gap-0.5', className)}
      role="list"
      aria-label={text('cardRowsLabel')}
      data-slack-thread-card-rows=""
      onClick={stopBubble}
      onDoubleClick={stopBubble}
      onMouseDown={stopBubble}
      onPointerDown={stopBubble}
    >
      {visible.map((item) => (
        <SlackThreadCardRow
          key={getWorkspaceAttachmentKey(item)}
          item={item}
          workspace={workspace}
        />
      ))}
      {hiddenCount > 0 || (expanded && items.length > SLACK_CARD_ROW_LIMIT) ? (
        <button
          type="button"
          className="flex h-5 w-fit items-center rounded-sm px-1 text-2xs leading-none text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={expanded}
          data-slack-thread-card-more=""
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? text('fewerThreads') : text('moreThreads', { count: hiddenCount })}
        </button>
      ) : null}
    </div>
  )
}

function SlackThreadCardRow({
  item,
  workspace
}: {
  item: WorkspaceAttachment
  workspace: Worktree
}): React.JSX.Element {
  const text = useSlackText()
  const [menuOpen, setMenuOpen] = useState(false)
  const label = slackReferenceDisplayLabel(item)
  const url = item.url
  const open = (): void => {
    if (url) {
      void openSlackThreadLink(url, workspace.id)
    } else {
      openSlackReferenceEditor(workspace, 'links')
    }
  }
  return (
    <div
      role="listitem"
      tabIndex={0}
      className="group/slack-card-row worktree-agent-row-hover flex h-6 min-w-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-[11px] leading-none text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title={label}
      aria-label={text('openItem', { label })}
      data-slack-thread-card-row={item.identifier}
      // The workspace menu opens in capture; this opts the row out so its own menu opens instead.
      {...{ [WORKTREE_NATIVE_CONTEXT_MENU_ATTR]: '' }}
      onClick={open}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          event.stopPropagation()
          open()
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setMenuOpen(true)
      }}
      onDragStart={stopBubble}
    >
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden>
        <SlackIcon className="size-3" />
      </span>
      <span className="min-w-0 flex-1 truncate font-normal text-foreground/80">{label}</span>
      <span
        className={cn(
          'inline-flex shrink-0 opacity-0 group-hover/slack-card-row:opacity-100 group-focus-within/slack-card-row:opacity-100',
          menuOpen && 'opacity-100'
        )}
      >
        <WorktreeCardRowActionsMenu
          label={text('moreActions')}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        >
          {url ? (
            <DropdownMenuItem onClick={() => void copySlackThreadLink(url)}>
              <Copy className="size-3.5" />
              {text('copyLink')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => openSlackReferenceEditor(workspace, 'links')}>
            <Pencil className="size-3.5" />
            {text('editLabelMenu')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void unlinkSlackReference(workspace, item)}>
            <Unlink className="size-3.5" />
            {text('unlink')}
          </DropdownMenuItem>
        </WorktreeCardRowActionsMenu>
      </span>
    </div>
  )
}

async function copySlackThreadLink(url: string): Promise<void> {
  try {
    // Electron clipboard IPC survives the menu's focus handoff, which can drop browser activation.
    await window.api.ui.writeClipboardText(url)
    toast.success(slackText('linkCopied'))
  } catch {
    toast.error(slackText('linkCopyFailed'))
  }
}
