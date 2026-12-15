import React from 'react'
import { ExternalLink, Pencil, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SlackIcon } from '@/components/icons/SlackIcon'
import type { WorkspaceAttachment, Worktree } from '../../../../shared/worktree/types'
import {
  normalizeSlackReferenceLabel,
  SLACK_REFERENCE_LABEL_MAX_LENGTH
} from '../../../../shared/fork/slack/slack-thread-url'
import { forkReferenceLabel } from '../../../../shared/fork/slack/slack-workspace-reference'
import { getWorkspaceAttachmentKey } from '../../../../shared/workspace-attachments/workspace-attachment-normalization'
import { openSlackThreadLink } from './slack-thread-link-open'
import { useSlackText } from './slack-text'

/** Sets or clears (empty) one item's label; other items pass through untouched. */
export function renameSlackReference(
  items: readonly WorkspaceAttachment[],
  key: string,
  label: string
): WorkspaceAttachment[] {
  const title = normalizeSlackReferenceLabel(label)
  return items.map((item) => {
    if (getWorkspaceAttachmentKey(item) !== key) {
      return item
    }
    const { title: _previous, ...rest } = item
    return title ? { ...rest, title } : rest
  })
}

/** The details dialog's row for a Slack thread: label first, renameable, opens in the Slack app. */
export function SlackLinkedItemRow({
  item,
  workspace,
  disabled,
  onRemove,
  onRename
}: {
  item: WorkspaceAttachment
  workspace?: Worktree
  disabled: boolean
  onRemove: () => void
  /** An empty label clears it. */
  onRename: (label: string) => void
}): React.JSX.Element {
  const text = useSlackText()
  const [editing, setEditing] = React.useState(false)
  const label = forkReferenceLabel(item)
  return (
    <div data-workspace-linked-item="" data-slack-linked-item="">
      <div className="flex min-h-8 min-w-0 items-center gap-1 py-1">
        <SlackIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 items-baseline gap-2 text-xs">
          {item.title ? (
            <>
              <span className="truncate font-medium">{item.title}</span>
              <span className="shrink-0 text-muted-foreground">{label}</span>
            </>
          ) : (
            <span className="shrink-0 font-medium">{label}</span>
          )}
          <span className="sr-only">{text('provider')}</span>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={disabled}
              aria-label={text('renameItem', { label })}
              onClick={() => setEditing((value) => !value)}
            >
              <Pencil className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{text('editLabel')}</TooltipContent>
        </Tooltip>
        {item.url ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={text('openItem', { label })}
            onClick={() => void openSlackThreadLink(item.url ?? '', workspace?.id)}
          >
            <ExternalLink className="size-3" />
          </Button>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={disabled}
              aria-label={text('unlink')}
              onClick={onRemove}
            >
              <X className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{text('unlink')}</TooltipContent>
        </Tooltip>
      </div>
      {editing ? (
        <SlackLabelEditor
          initial={item.title ?? ''}
          placeholder={label}
          disabled={disabled}
          onDone={(next) => {
            setEditing(false)
            if (next !== undefined) {
              onRename(next)
            }
          }}
        />
      ) : null}
    </div>
  )
}

function SlackLabelEditor({
  initial,
  placeholder,
  disabled,
  onDone
}: {
  initial: string
  placeholder: string
  disabled: boolean
  /** Undefined cancels. */
  onDone: (label: string | undefined) => void
}): React.JSX.Element {
  const text = useSlackText()
  const [value, setValue] = React.useState(initial)
  const settled = React.useRef(false)
  const finish = (label: string | undefined): void => {
    if (!settled.current) {
      settled.current = true
      onDone(label)
    }
  }
  return (
    <div className="pb-1.5 pl-5">
      <Input
        autoFocus
        value={value}
        disabled={disabled}
        maxLength={SLACK_REFERENCE_LABEL_MAX_LENGTH}
        placeholder={placeholder}
        aria-label={text('label')}
        density="compact"
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => finish(value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            finish(value)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finish(undefined)
          }
        }}
      />
    </div>
  )
}
