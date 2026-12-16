import React, { useState } from 'react'
import { toast } from 'sonner'
import { Copy, Pencil, Unlink } from 'lucide-react'
import { SlackIcon } from '@/components/icons/SlackIcon'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { WorktreeCardRowActionsMenu } from '@/components/sidebar/workspace-card/surface/WorktreeCardRowActionsMenu'
import { cn } from '@/lib/class-names'
import { WORKTREE_NATIVE_CONTEXT_MENU_ATTR } from '@/components/sidebar/workspace-actions/context-menu/worktree-context-menu-policy'
import type { WorkspaceAttachment, Worktree } from '../../../../shared/worktree/types'
import { getWorkspaceAttachmentKey } from '../../../../shared/workspace-attachments/workspace-attachment-normalization'
import { parseSlackThreadIdentifier } from '../../../../shared/fork/slack/slack-thread-url'
import {
  isSlackReference,
  openSlackReferenceEditor,
  slackReferenceDisplayLabel,
  unlinkSlackReference
} from './slack-workspace-actions'
import { openSlackThreadLink } from './slack-thread-link-open'
import { useSlackCardSettings } from './slack-card-settings-client'
import { slackText, useSlackText } from './slack-text'

// The card selects or opens its workspace on these; the badge and its list keep them.
const stopBubble = (event: React.SyntheticEvent): void => event.stopPropagation()
const BUBBLE_GUARDS = {
  onClick: stopBubble,
  onDoubleClick: stopBubble,
  onMouseDown: stopBubble,
  onPointerDown: stopBubble,
  onKeyDown: stopBubble,
  onContextMenu: stopBubble
}

/** Slack threads, newest message first; unparsable ones by link order, last linked first. */
export function newestSlackThreadsFirst(
  items: readonly WorkspaceAttachment[] | undefined
): WorkspaceAttachment[] {
  const ts = (item: WorkspaceAttachment): number =>
    Number(parseSlackThreadIdentifier(item.identifier)?.threadTs ?? Number.NEGATIVE_INFINITY)
  return (items ?? [])
    .filter(isSlackReference)
    .map((item, index) => ({ item, index, ts: ts(item) }))
    .sort((a, b) => b.ts - a.ts || b.index - a.index)
    .map(({ item }) => item)
}

/** The card's Slack badge: icon, count and the latest thread; a click lists every thread. */
export function SlackReferenceBadge({
  workspace,
  items
}: {
  workspace: Worktree
  items: readonly WorkspaceAttachment[] | undefined
}): React.JSX.Element | null {
  const text = useSlackText()
  const settings = useSlackCardSettings()
  const [open, setOpen] = useState(false)
  const threads = newestSlackThreadsFirst(items)
  if (threads.length === 0) {
    return null
  }
  const latest = slackReferenceDisplayLabel(threads[0])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-5 max-w-36 min-w-0 shrink items-center gap-1.5 rounded-sm px-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={text('showThreads', { count: threads.length, label: latest })}
          data-slack-reference-badge=""
          {...BUBBLE_GUARDS}
        >
          <span className="workspace-reference-stack" data-workspace-reference-stack="slack">
            <span className="workspace-reference-stack-front" aria-hidden>
              <SlackIcon className="text-muted-foreground" />
            </span>
            {threads.length > 1 ? (
              <span
                className="workspace-reference-stack-count text-3xs leading-none font-medium text-muted-foreground"
                data-reference-count=""
                aria-hidden
              >
                {threads.length}
              </span>
            ) : null}
          </span>
          {settings?.showThreadsOnCards === true ? (
            <span
              className="min-w-0 truncate text-2xs leading-none text-muted-foreground"
              data-slack-latest-thread=""
              aria-hidden
            >
              {latest}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-72"
        // Portaled content still bubbles through the card in React; rows open their own menu.
        {...{ [WORKTREE_NATIVE_CONTEXT_MENU_ATTR]: '' }}
        {...BUBBLE_GUARDS}
      >
        <ul
          className="scrollbar-sleek flex max-h-72 flex-col gap-0.5 overflow-y-auto p-1"
          role="list"
          aria-label={text('cardRowsLabel')}
        >
          {threads.map((item) => (
            <SlackThreadListRow
              key={getWorkspaceAttachmentKey(item)}
              item={item}
              workspace={workspace}
              onDone={() => setOpen(false)}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

function SlackThreadListRow({
  item,
  workspace,
  onDone
}: {
  item: WorkspaceAttachment
  workspace: Worktree
  onDone: () => void
}): React.JSX.Element {
  const text = useSlackText()
  const [menuOpen, setMenuOpen] = useState(false)
  const label = slackReferenceDisplayLabel(item)
  const url = item.url
  const edit = (): void => {
    onDone()
    openSlackReferenceEditor(workspace, 'links')
  }
  return (
    <li
      className="group/slack-thread flex min-w-0 items-center gap-1 rounded-sm pr-0.5 hover:bg-accent focus-within:bg-accent"
      data-slack-thread-row={item.identifier}
      onContextMenu={(event) => {
        event.preventDefault()
        setMenuOpen(true)
      }}
    >
      <button
        type="button"
        className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={label}
        aria-label={text('openItem', { label })}
        onClick={() => {
          onDone()
          if (url) {
            void openSlackThreadLink(url, workspace.id)
          } else {
            openSlackReferenceEditor(workspace, 'links')
          }
        }}
      >
        <SlackIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
      <span
        className={cn(
          'inline-flex shrink-0 opacity-0 group-hover/slack-thread:opacity-100 group-focus-within/slack-thread:opacity-100',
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
          <DropdownMenuItem onClick={edit}>
            <Pencil className="size-3.5" />
            {text('editLabelMenu')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void unlinkSlackReference(workspace, item)}>
            <Unlink className="size-3.5" />
            {text('unlink')}
          </DropdownMenuItem>
        </WorktreeCardRowActionsMenu>
      </span>
    </li>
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
