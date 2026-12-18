import { isRemoteRuntimePtyId } from '../../../shared/remote-runtime/remote-runtime-pty-id'
import type { TerminalInputKind } from '../../../shared/terminal/input/terminal-input-kind'
import type { TerminalInputSource } from '../../runtime/terminal/input/terminal-input-admission'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcCallerScope } from '../../runtime/rpc/callers/rpc-caller-scope'
import { forkWorkspaceIdleRecorder } from './workspace-idle-host'
import {
  isOwnerChatSend,
  isOwnerTerminalSend,
  isOwnerWindowTerminalInput,
  isOwnerWorkspace
} from './workspace-idle-input'

// Every entry point runs inside this: a stamp must never cost the owner a keystroke or a send.
function safely(stamp: () => void): void {
  try {
    stamp()
  } catch {
    // No app environment (some tests), no profile yet, or a caller shaped unlike the real one.
  }
}

function note(worktreeId: string): void {
  forkWorkspaceIdleRecorder().noteInput(worktreeId)
}

/** fork(workspace-idle) seam in write-input.ts: this computer's window typed into a local PTY. */
export function noteForkWindowTerminalInput(
  runtime: { getKnownWorktreeIdForPty: (ptyId: string) => string | null } | null | undefined,
  ptyId: string,
  inputKind: TerminalInputKind,
  data: string
): void {
  safely(() => {
    // A paired server's terminal is that server's to record.
    if (!runtime || isRemoteRuntimePtyId(ptyId) || !isOwnerWindowTerminalInput(inputKind, data)) {
      return
    }
    const worktreeId = runtime.getKnownWorktreeIdForPty(ptyId)
    if (isOwnerWorkspace(worktreeId)) {
      note(worktreeId)
    }
  })
}

/** fork(workspace-idle) seam in the runtime's sendTerminal: a window or phone sent this host input. */
export function noteForkTerminalSend(
  worktreeId: string | null | undefined,
  action: { text?: string; enter?: boolean; interrupt?: boolean },
  options: { inputKind: TerminalInputKind; inputSource?: TerminalInputSource }
): void {
  safely(() => {
    if (isOwnerWorkspace(worktreeId) && isOwnerTerminalSend(action, options)) {
      note(worktreeId)
    }
  })
}

/** fork(workspace-idle) seam in sendTerminalAgentPrompt: a prompt typed to a running agent. */
export function noteForkAgentPromptSend(
  worktreeId: string | null | undefined,
  prompt: string,
  options: { inputKind: TerminalInputKind; inputSource?: TerminalInputSource }
): void {
  noteForkTerminalSend(worktreeId, { text: prompt, enter: true }, options)
}

type ChatSendContext = {
  caller?: RpcCallerIdentity
  callerScope?: RpcCallerScope
  plugin?: unknown
}

/** fork(workspace-idle) seam in agentSession.send: the owner sent a chat in a workspace a message. */
export function noteForkChatSend(
  context: ChatSendContext,
  host: {
    deps: {
      store: {
        getConversation: (
          sessionId: string
        ) => { location: { workspaceId: string } } | null | undefined
      }
    }
  },
  sessionId: string,
  result: { ok: boolean }
): void {
  safely(() => {
    if (!result.ok || !isOwnerChatSend(context)) {
      return
    }
    const worktreeId = host.deps.store.getConversation(sessionId)?.location.workspaceId
    if (isOwnerWorkspace(worktreeId)) {
      note(worktreeId)
    }
  })
}
