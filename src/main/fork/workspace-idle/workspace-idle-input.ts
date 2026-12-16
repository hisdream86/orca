import {
  isTerminalPointerReportOnly,
  isUntypedTerminalInput
} from '../../../shared/terminal/input/terminal-untyped-input'
import type { TerminalInputKind } from '../../../shared/terminal/input/terminal-input-kind'
import { isPersonWorkspaceKey } from '../../../shared/workspace/identity/person-workspace-key'
import type { TerminalInputSource } from '../../runtime/terminal/input/terminal-input-admission'
import {
  isPersonRpcCaller,
  type RpcCallerIdentity
} from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcCallerScope } from '../../runtime/rpc/callers/rpc-caller-scope'
import { ownsHostReadMarks } from '../../bots/team-share/teammate-rules'

type TerminalAction = { text?: string; enter?: boolean; interrupt?: boolean }

/** Text a program reads: not empty, a terminal's reply, focus or pointer reports. */
function typesSomething(data: string | undefined): boolean {
  return (
    typeof data === 'string' &&
    data.length > 0 &&
    !isUntypedTerminalInput(data) &&
    !isTerminalPointerReportOnly(data)
  )
}

/** A teammate's own terminals and chats are filed under `person:` keys; theirs is not the owner's input. */
export function isOwnerWorkspace(worktreeId: string | null | undefined): worktreeId is string {
  return (
    typeof worktreeId === 'string' && worktreeId.length > 0 && !isPersonWorkspaceKey(worktreeId)
  )
}

/** Keys from this computer's own window. Launch writes, mail and terminal replies do not count. */
export function isOwnerWindowTerminalInput(inputKind: TerminalInputKind, data: string): boolean {
  return inputKind === 'driving' && typesSomething(data)
}

/** Input a person's window or phone sent this host. Agents' CLI calls arrive as `programmatic`,
 *  orchestration mail as `orchestration` and startup prompts as `launch`, so none counts. */
export function isOwnerTerminalSend(
  action: TerminalAction,
  options: { inputKind: TerminalInputKind; inputSource?: TerminalInputSource }
): boolean {
  if (
    options.inputKind !== 'driving' ||
    (options.inputSource !== 'desktop' && options.inputSource !== 'mobile')
  ) {
    return false
  }
  return action.enter === true || action.interrupt === true || typesSomething(action.text)
}

/** A chat message from the owner's window, phone or paired desktop; not an agent's CLI, a plugin
 *  or a teammate the owner shared a bot with. */
export function isOwnerChatSend(context: {
  caller?: RpcCallerIdentity
  callerScope?: RpcCallerScope
  plugin?: unknown
}): boolean {
  return isPersonRpcCaller(context) && ownsHostReadMarks(context.callerScope)
}
