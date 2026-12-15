import type { WorkspaceAttachment } from '../../../shared/worktree/types'
import {
  getWorkspaceReferenceIdentifier,
  getWorkspaceReferenceIdentity
} from '../../../shared/workspace-attachments/workspace-reference-identity'
import type { CommandHandler, HandlerContext } from '../../dispatch/dispatch'
import {
  getOptionalStringFlagAllowingEmpty,
  getPresentNonBlankRepeatedStringFlag
} from '../../arguments/flags'
import { printResult } from '../../output/command-result-output'
import { assertReferenceWritesSupported } from '../../references/reference-input'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  normalizeSlackReferenceLabel,
  slackThreadReference
} from '../../../shared/fork/slack/slack-thread-url'
import { listReferences, workspaceTarget } from './slack-reference-runtime'
import { SLACK_TEAM_HANDLERS } from './slack-team-handlers'
import { SLACK_ROWS_HANDLERS } from './slack-rows-handlers'

function referenceLabel(item: WorkspaceAttachment): string {
  return (
    item.url ??
    getWorkspaceReferenceIdentifier(item) ??
    `${item.provider}:${item.type}:${item.number}`
  )
}

/** Upstream's list, plus each reference's user label as a third column. */
async function listWithLabels(context: HandlerContext): Promise<void> {
  const result = await listReferences(context.client, workspaceTarget(context))
  printResult(result, context.json, ({ references }) =>
    references.length
      ? references
          .map((item) => [referenceLabel(item), item.key, item.title].filter(Boolean).join('\t'))
          .join('\n')
      : 'No linked references.'
  )
}

function requestedLabel(context: HandlerContext, operation: 'add' | 'label'): string | undefined {
  const value = getOptionalStringFlagAllowingEmpty(context.flags, 'label')
  if (context.flags.get('clear') === true) {
    if (operation !== 'label' || value !== undefined) {
      throw new RuntimeClientError('invalid_argument', 'Pass --label or --clear, not both.')
    }
    return undefined
  }
  if (value === undefined) {
    throw new RuntimeClientError('invalid_argument', 'Pass --label <text>, or --clear.')
  }
  return normalizeSlackReferenceLabel(value)
}

function requestedThread(context: HandlerContext, operation: 'add' | 'label') {
  const urls = getPresentNonBlankRepeatedStringFlag(context.flags, 'url')
  const keys =
    operation === 'label' ? getPresentNonBlankRepeatedStringFlag(context.flags, 'key') : []
  if (urls.length + keys.length !== 1) {
    throw new RuntimeClientError(
      'invalid_argument',
      'A label names one Slack thread reference; pass exactly one Slack URL.'
    )
  }
  if (keys.length) {
    return { key: keys[0], item: null }
  }
  try {
    const item = slackThreadReference(urls[0])
    return { key: getWorkspaceReferenceIdentity(item), item }
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      error instanceof Error ? error.message : 'Unsupported Slack URL.'
    )
  }
}

/** `reference label`, and `reference add --label`: links the thread if needed, then labels it. */
async function mutateSlackLabel(context: HandlerContext, operation: 'add' | 'label') {
  const { client, json } = context
  const target = workspaceTarget(context)
  const label = requestedLabel(context, operation)
  const requested = requestedThread(context, operation)
  await assertReferenceWritesSupported(client)
  const before = await listReferences(client, target)
  const workspace = before.result.worktree
  const workspaceSelector = workspace.identity
    ? `identity:${workspace.identity.key}`
    : `id:${workspace.id}`
  const stored = before.result.references.map(({ key, selected: _selected, ...item }) => ({
    item,
    // Reference keys come from the host, which may run a different build.
    keys: new Set([key, getWorkspaceReferenceIdentity(item)])
  }))
  const base = stored.map(({ item }) => item)
  const linked = stored.find(({ keys }) => keys.has(requested.key))
  if (linked && linked.item.provider !== 'slack') {
    throw new RuntimeClientError('invalid_argument', 'Only Slack thread references take a label.')
  }
  const added = !linked && operation === 'add' ? requested.item : null
  const adding = added !== null
  const relabeling = Boolean(linked) && (linked?.item.title ?? undefined) !== label
  const change = {
    key: requested.key,
    operation: adding ? 'add' : 'label',
    changed: adding || relabeling,
    ...(adding || relabeling ? {} : { reason: linked ? 'unchanged' : 'not_linked' })
  }
  if (change.changed) {
    const withLabel = (item: WorkspaceAttachment): WorkspaceAttachment => {
      const { title: _previous, ...rest } = item
      return label ? { ...rest, title: label } : rest
    }
    const linkedItems = added
      ? [...base, withLabel(added)]
      : stored.map(({ item }) => (item === linked?.item ? withLabel(item) : item))
    const updates = { linkedItemsBase: base, linkedItems, linkedItemsSelectionChanged: false }
    await (workspace.kind === 'folder'
      ? client.call('folderWorkspace.update', {
          folderWorkspaceId: workspace.id.slice('folder:'.length),
          updates
        })
      : client.call('worktree.set', { worktree: workspaceSelector, ...updates }))
  }
  const result = await listReferences(client, { worktree: workspaceSelector })
  const changes = [change]
  printResult({ ...result, result: { ...result.result, changes } }, json, () =>
    changes
      .map(({ key, operation: op, changed, reason }) =>
        [op, changed ? 'changed' : reason, key].join('\t')
      )
      .join('\n')
  )
}

/** Wraps upstream's reference handlers; the one upstream seam is the handler group's load(). */
export function withForkSlackReferenceHandlers(
  upstream: Record<string, CommandHandler>
): Record<string, CommandHandler> {
  return {
    ...upstream,
    'reference list': listWithLabels,
    'reference add': (context) =>
      context.flags.has('label')
        ? mutateSlackLabel(context, 'add')
        : upstream['reference add'](context),
    'reference label': (context) => mutateSlackLabel(context, 'label'),
    ...SLACK_TEAM_HANDLERS,
    ...SLACK_ROWS_HANDLERS
  }
}
