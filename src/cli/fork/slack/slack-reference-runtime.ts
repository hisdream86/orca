import type { RuntimeReferenceListResult } from '../../../shared/workspace-attachments/runtime-reference-contracts'
import type { HandlerContext } from '../../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import type { RuntimeRpcSuccess } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'

/** Copies of upstream's private reference.ts helpers, so that file stays untouched. Keep in step. */

export async function listReferences(
  client: HandlerContext['client'],
  params: unknown
): Promise<RuntimeRpcSuccess<RuntimeReferenceListResult>> {
  try {
    return await client.call<RuntimeReferenceListResult>('reference.list', params)
  } catch (error) {
    if (error instanceof RuntimeClientError && error.code === 'method_not_found') {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'This Orca host does not support reference commands yet. Update Orca on the execution host.'
      )
    }
    throw error
  }
}

export function workspaceTarget({ flags, client, cwd }: HandlerContext, required = true) {
  const selector = required
    ? getRequiredStringFlag(flags, 'worktree')
    : getOptionalStringFlag(flags, 'worktree')
  if (selector !== 'current' && selector !== 'active') {
    return {
      worktree: selector,
      ...(!client.isRemote && selector?.startsWith('path:') ? { cwd } : {})
    }
  }
  if (client.isRemote) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${selector} is a local cwd shortcut. Pass an explicit worktree selector on the remote host.`
    )
  }
  return { worktree: 'current', cwd }
}
