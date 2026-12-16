import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  WorkspaceIdleRecorder,
  workspaceIdleStatePath
} from '../../../shared/fork/workspace-idle/workspace-idle-recorder'
import {
  FORK_WORKSPACE_IDLE_RPC,
  normalizeWorkspaceIdleHostSnapshot
} from '../../../shared/fork/workspace-idle/workspace-idle-rpc'
import { workspaceIdleBucket } from '../../../shared/fork/workspace-idle/workspace-idle-bucket'
import { DEFAULT_WORKSPACE_IDLE_SETTINGS } from '../../../shared/fork/workspace-idle/workspace-idle-settings'
import {
  PTY_A,
  setupMainOwnedWorkspace,
  WORKTREE_ID
} from '../../runtime/terminal/layout/main-owned-workspace-runtime-fixture'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { setForkWorkspaceIdleRecorderForTests } from './workspace-idle-host'
import { noteForkChatSend, noteForkWindowTerminalInput } from './workspace-idle-input-seams'
import { FORK_WORKSPACE_IDLE_METHODS } from './workspace-idle-rpc-methods'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 16, 12)

let dir: string
let recorder: WorkspaceIdleRecorder

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fork-workspace-idle-main-'))
  recorder = new WorkspaceIdleRecorder(workspaceIdleStatePath(dir), { now: () => NOW })
  setForkWorkspaceIdleRecorderForTests(recorder)
})

afterEach(async () => {
  setForkWorkspaceIdleRecorderForTests(null)
  await recorder.flush()
  await rm(dir, { recursive: true, force: true })
})

async function stamped(id = WORKTREE_ID): Promise<boolean> {
  return id in (await recorder.snapshot([{ id, createdAt: 1 }])).inputAt
}

describe('terminal input that counts', () => {
  it.each(['desktop', 'mobile'] as const)(
    'counts the %s typing into a terminal through the runtime',
    async (inputSource) => {
      const { runtime, handleOf } = await setupMainOwnedWorkspace()
      await runtime.sendTerminal(
        handleOf(PTY_A),
        { text: 'ls', enter: true },
        { inputKind: 'driving', inputSource }
      )
      expect(await stamped()).toBe(true)
    }
  )

  it('never counts agents, bots, orchestration, launch prompts or terminal replies', async () => {
    const { runtime, handleOf } = await setupMainOwnedWorkspace()
    const handle = handleOf(PTY_A)
    // An agent's or bot's `orca terminal send` arrives as programmatic.
    await runtime.sendTerminal(
      handle,
      { text: 'x', enter: true },
      { inputKind: 'driving', inputSource: 'programmatic' }
    )
    await runtime.sendTerminal(
      handle,
      { text: 'x', enter: true },
      { inputKind: 'driving', inputSource: 'legacy' }
    )
    await runtime.sendTerminal(
      handle,
      { text: 'x', enter: true },
      { inputKind: 'orchestration', inputSource: 'desktop' }
    )
    await runtime.sendTerminal(
      handle,
      { text: '\u001b[?1;2c' },
      { inputKind: 'query-reply', inputSource: 'mobile' }
    )
    // A focus report or a mouse hover from the owner's own window types nothing.
    await runtime.sendTerminal(
      handle,
      { text: '\u001b[I' },
      { inputKind: 'driving', inputSource: 'desktop' }
    )
    await runtime.sendTerminal(
      handle,
      { text: '\u001b[<35;10;5M' },
      { inputKind: 'driving', inputSource: 'desktop' }
    )
    // Taskcatcher starting an agent writes its prompt as launch input.
    await runtime.sendTerminal(
      handle,
      { text: 'review PR', enter: true },
      { inputKind: 'launch', inputSource: 'programmatic' }
    )
    noteForkWindowTerminalInput(runtime, PTY_A, 'launch', 'claude\r')
    noteForkWindowTerminalInput(runtime, PTY_A, 'orchestration', 'mail\r')
    noteForkWindowTerminalInput(runtime, PTY_A, 'driving', '\u001b[<0;3;4M')
    expect(await stamped()).toBe(false)

    noteForkWindowTerminalInput(runtime, PTY_A, 'driving', 'g')
    expect(await stamped()).toBe(true)
  })
})

describe('chat messages that count', () => {
  const host = {
    deps: {
      store: {
        getConversation: (id: string) =>
          id === 'chat-1' ? { location: { workspaceId: WORKTREE_ID } } : undefined
      }
    }
  }

  it("counts the owner's window, phone and paired desktop, never an agent, plugin or teammate", async () => {
    const notOwner = [
      { caller: { kind: 'local-cli' as const } },
      { caller: { kind: 'paired-device' as const, deviceId: 'mac', agent: true as const } },
      { caller: { kind: 'desktop' as const }, plugin: { id: 'p' } },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'teammate' },
        callerScope: { kind: 'bot-share' as const, botId: 'b', accountId: 'a' }
      },
      {}
    ]
    for (const context of notOwner) {
      noteForkChatSend(context, host, 'chat-1', { ok: true })
    }
    // A send the host refused never reached the chat.
    noteForkChatSend({ caller: { kind: 'desktop' } }, host, 'chat-1', { ok: false })
    expect(await stamped()).toBe(false)

    noteForkChatSend({ caller: { kind: 'paired-device', deviceId: 'iphone' } }, host, 'chat-1', {
      ok: true
    })
    expect(await stamped()).toBe(true)
  })
})

describe('server to client', () => {
  it('answers each paired client the stamps it paints, through the real dispatcher', async () => {
    const { runtime, handleOf } = await setupMainOwnedWorkspace()
    const createdAt = NOW - 9 * DAY
    Object.assign(runtime.requireStore(), {
      getAllWorktreeMeta: () => ({
        [WORKTREE_ID]: { createdAt },
        'repo-1::/untouched': { createdAt }
      }),
      getFolderWorkspaces: () => []
    })
    await runtime.sendTerminal(
      handleOf(PTY_A),
      { text: 'y', enter: true },
      { inputKind: 'driving', inputSource: 'mobile' }
    )
    const dispatcher = new RpcDispatcher({ runtime, methods: FORK_WORKSPACE_IDLE_METHODS })
    const response = await dispatcher.dispatch(
      { id: '1', authToken: 'local', method: FORK_WORKSPACE_IDLE_RPC.list },
      { caller: { kind: 'paired-device', deviceId: 'mac' }, clientKind: 'runtime' }
    )
    expect(response.ok).toBe(true)
    const snapshot = normalizeWorkspaceIdleHostSnapshot(response.ok ? response.result : null)
    expect(Object.keys(snapshot.inputAt)).toEqual([WORKTREE_ID])
    expect(snapshot.baselineAt).toEqual({
      [WORKTREE_ID]: createdAt,
      'repo-1::/untouched': createdAt
    })
    expect(
      workspaceIdleBucket(snapshot.inputAt[WORKTREE_ID]!, NOW, DEFAULT_WORKSPACE_IDLE_SETTINGS)
    ).toBe(0)
    // Untouched since a bot made it 9 days ago: red.
    expect(
      workspaceIdleBucket(
        snapshot.baselineAt['repo-1::/untouched']!,
        NOW,
        DEFAULT_WORKSPACE_IDLE_SETTINGS
      )
    ).toBe(3)
  })
})
