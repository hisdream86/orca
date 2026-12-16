import { defineMethod } from '../../runtime/rpc/core'
import { FORK_WORKSPACE_IDLE_RPC } from '../../../shared/fork/workspace-idle/workspace-idle-rpc'
import type { WorkspaceIdleKnownWorkspace } from '../../../shared/fork/workspace-idle/workspace-idle-recorder'
import {
  getWorktreeIdFromHostIdentity,
  isWorktreeHostIdentity
} from '../../../shared/worktree/host-qualified-identity'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { forkWorkspaceIdleRecorder } from './workspace-idle-host'

/** This host's workspaces with their creation time, from its own records. */
export function workspaceIdleKnownWorkspaces(
  store: Pick<RuntimeStore, 'getAllWorktreeMeta' | 'getFolderWorkspaces'>
): WorkspaceIdleKnownWorkspace[] {
  const known: WorkspaceIdleKnownWorkspace[] = []
  for (const [key, meta] of Object.entries(store.getAllWorktreeMeta() ?? {})) {
    known.push({
      // Same-id twins are keyed per host; clients address a row by its bare id.
      id: isWorktreeHostIdentity(key) ? getWorktreeIdFromHostIdentity(key) : key,
      createdAt: meta.createdAt ?? meta.cliProvenance?.createdAt
    })
  }
  for (const folder of store.getFolderWorkspaces?.() ?? []) {
    known.push({ id: folderWorkspaceKey(folder.id), createdAt: folder.createdAt })
  }
  return known
}

/** Read by the sidebar of every client paired with this host. Unlisted for teammates, so refused. */
export const FORK_WORKSPACE_IDLE_METHODS = [
  defineMethod({
    name: FORK_WORKSPACE_IDLE_RPC.list,
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime }) =>
      forkWorkspaceIdleRecorder().snapshot(workspaceIdleKnownWorkspaces(runtime.requireStore()))
  })
]
