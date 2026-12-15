import type { WorkspaceAttachment } from '../../worktree/types'
import { isForkAttachmentProvider } from '../core/fork-attachment-provider'
import { isSlackHostname, slackThreadLabel, slackThreadReference } from './slack-thread-url'

/** Hooks the upstream reference code calls at its `fork(slack)` seams. */

export function parseForkReferenceRoute(
  url: URL,
  providerHint: WorkspaceAttachment['provider'] | undefined,
  input: string
): WorkspaceAttachment | null {
  // A reply names its thread root in ?thread_ts=, which the caller's URL has stripped.
  return isForkAttachmentProvider(providerHint) || isSlackHostname(url.hostname)
    ? slackThreadReference(input)
    : null
}

/** Archive and app.slack.com client links to one thread are the same reference. */
export function forkReferenceIdentity(item: Pick<WorkspaceAttachment, 'identifier'>): string {
  return JSON.stringify(['slack', 'issue', item.identifier])
}

export function forkReferenceLabel(item: Pick<WorkspaceAttachment, 'identifier'>): string {
  return slackThreadLabel(item.identifier) ?? item.identifier ?? 'Slack thread'
}
