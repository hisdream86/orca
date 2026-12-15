import type React from 'react'
import { SlackIcon } from '@/components/icons/SlackIcon'
import type { WorkspaceAttachment } from '../../../../shared/worktree/types'
import { isSlackReference, slackReferenceDisplayLabel } from './slack-workspace-actions'
import { useSlackText } from './slack-text'

/** The card's Slack stack, in upstream's reference-stack styling; rendered at one badges seam. */
export function SlackReferenceBadge({
  items,
  wrap
}: {
  items: readonly WorkspaceAttachment[] | undefined
  /** Upstream's task-stack hover wrapper, when the card has one. */
  wrap?: (badge: React.ReactNode) => React.ReactNode
}): React.JSX.Element | null {
  const text = useSlackText()
  const slackItems = items?.filter(isSlackReference) ?? []
  if (slackItems.length === 0) {
    return null
  }
  const label =
    slackItems.length === 1
      ? text('linkedThread', { label: slackReferenceDisplayLabel(slackItems[0]) })
      : text('stackSummary', {
          count: slackItems.length,
          references: slackItems.map(slackReferenceDisplayLabel).join(', ')
        })
  const stack = (
    <span className="workspace-reference-stack" data-workspace-reference-stack="slack">
      <span className="workspace-reference-stack-front" data-reference-front="" aria-hidden>
        <SlackIcon className="text-muted-foreground" />
      </span>
      {slackItems.length > 1 ? (
        <span
          className="workspace-reference-stack-count text-3xs leading-none font-medium text-muted-foreground"
          data-reference-count=""
          aria-hidden
        >
          {slackItems.length}
        </span>
      ) : null}
      <span className="sr-only">{label}</span>
    </span>
  )
  return <>{wrap ? wrap(stack) : stack}</>
}
