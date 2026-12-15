import React, { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SlackIcon } from '@/components/icons/SlackIcon'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { WorkspaceAttachment } from '../../../../shared/worktree/types'
import {
  normalizeSlackReferenceLabel,
  parseSlackThreadUrl,
  SLACK_REFERENCE_LABEL_MAX_LENGTH,
  slackThreadReference
} from '../../../../shared/fork/slack/slack-thread-url'
import { useSlackText } from './slack-text'

type Props = {
  disabled: boolean
  /** False when the workspace refused it (duplicate); the field shows that error itself. */
  onAdd: (item: WorkspaceAttachment) => boolean
}

/** Paste a thread link plus an optional label; opens itself for "Add Slack Thread…". */
export function SlackThreadReferenceForm({ disabled, onAdd }: Props): React.JSX.Element {
  const text = useSlackText()
  const activeModal = useAppStoreKey('activeModal')
  const modalData = useAppStoreKey('modalData')
  const [open, setOpen] = useState(activeModal === 'edit-meta' && modalData.focus === 'slack')
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const urlRef = useRef<HTMLInputElement>(null)
  const urlId = useId()
  const labelId = useId()
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => urlRef.current?.focus({ preventScroll: true }))
    }
  }, [open])
  const valid = parseSlackThreadUrl(url) !== null
  const submit = (): void => {
    if (!valid || disabled) {
      return
    }
    const title = normalizeSlackReferenceLabel(label)
    if (onAdd({ ...slackThreadReference(url), ...(title ? { title } : {}) })) {
      setUrl('')
      setLabel('')
      setOpen(false)
    }
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      submit()
    } else if (event.key === 'Escape' && (url || label)) {
      event.preventDefault()
      event.stopPropagation()
      setUrl('')
      setLabel('')
    }
  }
  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <SlackIcon className="size-3" />
        {text('addThread')}
      </Button>
    )
  }
  return (
    <div
      className="space-y-2 rounded-md border border-border p-2"
      data-slack-thread-reference-form=""
    >
      <div className="space-y-1">
        <Label htmlFor={urlId} variant="settings">
          {text('threadUrl')}
        </Label>
        <Input
          ref={urlRef}
          id={urlId}
          value={url}
          disabled={disabled}
          placeholder={text('threadUrlPlaceholder')}
          aria-invalid={Boolean(url.trim()) && !valid ? true : undefined}
          density="compact"
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {url.trim() && !valid ? (
          <p className="text-xs text-destructive">{text('threadUrlInvalid')}</p>
        ) : null}
      </div>
      <div className="space-y-1">
        <Label htmlFor={labelId} variant="settings">
          {text('labelOptional')}
        </Label>
        <Input
          id={labelId}
          value={label}
          disabled={disabled}
          maxLength={SLACK_REFERENCE_LABEL_MAX_LENGTH}
          placeholder={text('labelPlaceholder')}
          density="compact"
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="flex justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={disabled}
          onClick={() => {
            setUrl('')
            setLabel('')
            setOpen(false)
          }}
        >
          {text('cancel')}
        </Button>
        <Button type="button" size="xs" disabled={disabled || !valid} onClick={submit}>
          {text('addThreadSubmit')}
        </Button>
      </div>
    </div>
  )
}
