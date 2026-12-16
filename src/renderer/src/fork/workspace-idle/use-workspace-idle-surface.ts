import { useIntlLocale } from '@/i18n/use-translate'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useNow } from '@/lib/window-activity/use-now'
import { useWorktreeRuntimeTarget } from '@/runtime/rpc/targets/use-worktree-runtime-target'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  workspaceIdleBucket,
  workspaceIdleSince
} from '../../../../shared/fork/workspace-idle/workspace-idle-bucket'
import { useWorkspaceIdleSettings } from './workspace-idle-settings-client'
import { useWorkspaceIdleHostSnapshot } from './workspace-idle-host-snapshots'
import { useWorkspaceIdleText } from './workspace-idle-text'
import './workspace-idle.css'

const LOCAL_TARGET: RuntimeClientTarget = { kind: 'local' }

export type WorkspaceIdleSurfaceProps = { 'data-fork-idle'?: string; title?: string }

const NONE: WorkspaceIdleSurfaceProps = {}

/** fork(workspace-idle) seam in the card surface: its tint, bar and age tooltip, spread on the card. */
export function useWorkspaceIdleSurface(worktree: {
  id: string
  createdAt?: number
}): WorkspaceIdleSurfaceProps {
  const settings = useWorkspaceIdleSettings()
  const enabled = settings?.enabled === true
  // Direct-SSH workspaces have no runtime target; this computer's runtime records their terminals.
  const target = useWorktreeRuntimeTarget(worktree.id) ?? LOCAL_TARGET
  const snapshot = useWorkspaceIdleHostSnapshot(enabled ? target : null)
  const now = useNow(60_000, enabled && snapshot !== null)
  const locale = useIntlLocale()
  const text = useWorkspaceIdleText()
  if (!enabled || !settings || !snapshot) {
    return NONE
  }
  const since = workspaceIdleSince(
    snapshot.inputAt[worktree.id],
    snapshot.baselineAt[worktree.id],
    worktree.createdAt
  )
  if (!since) {
    return NONE
  }
  const age = formatUiShortTimeAgo(since.at, locale, now)
  return {
    'data-fork-idle': String(workspaceIdleBucket(since.at, now, settings)),
    title: text(since.input ? 'lastInputTooltip' : 'noInputTooltip', { age })
  }
}
