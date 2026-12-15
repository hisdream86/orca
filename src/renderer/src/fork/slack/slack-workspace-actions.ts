import { toast } from 'sonner'
import { useAppStore } from '@/store'
import type { WorkspaceAttachment, Worktree } from '../../../../shared/worktree/types'
import { getWorkspaceAttachments } from '../../../../shared/workspace-attachments/workspace-attachments'
import { getWorkspaceAttachmentKey } from '../../../../shared/workspace-attachments/workspace-attachment-normalization'
import { buildWorkspaceAttachmentEdits } from '@/components/sidebar/workspace-card/metadata/worktree-attachment-editing'
import { forkReferenceLabel } from '../../../../shared/fork/slack/slack-workspace-reference'

type SlackWorkspace = Pick<Worktree, 'id' | 'repoId' | 'hostId' | 'displayName' | 'comment'>

// Non-hook read so React Compiler does not treat `useAppStore.getState()` as a hook.
const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

export function isSlackReference(item: WorkspaceAttachment): boolean {
  return item.provider === 'slack'
}

export function withoutSlackReferences(
  items: readonly WorkspaceAttachment[] | undefined
): readonly WorkspaceAttachment[] | undefined {
  return items?.filter((item) => !isSlackReference(item))
}

/** The user's label when set; otherwise channel · date. */
export function slackReferenceDisplayLabel(item: WorkspaceAttachment): string {
  return item.title || forkReferenceLabel(item)
}

/** Opens the workspace details dialog; 'slack' opens its Slack thread form. */
export function openSlackReferenceEditor(
  workspace: SlackWorkspace,
  focus: 'slack' | 'links'
): void {
  getAppStoreState().openModal('edit-meta', {
    worktreeId: workspace.id,
    repoId: workspace.repoId,
    executionHostId: workspace.hostId,
    currentDisplayName: workspace.displayName,
    currentComment: workspace.comment,
    focus
  })
}

export async function unlinkSlackReference(
  workspace: SlackWorkspace & Parameters<typeof getWorkspaceAttachments>[0],
  item: WorkspaceAttachment
): Promise<void> {
  const initial = getWorkspaceAttachments(workspace)
  const key = getWorkspaceAttachmentKey(item)
  const draft = initial.filter((entry) => getWorkspaceAttachmentKey(entry) !== key)
  const result = await getAppStoreState().updateWorktreeMeta(
    workspace.id,
    buildWorkspaceAttachmentEdits({ initial, draft }),
    { executionHostId: workspace.hostId ?? 'local' }
  )
  if (!result.ok) {
    toast.error(result.error)
  }
}
