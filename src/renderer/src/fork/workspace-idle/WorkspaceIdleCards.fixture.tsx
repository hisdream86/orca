import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import WorktreeCard from '../../components/sidebar/workspace-card/surface/WorktreeCard'
import {
  FIXTURE_REPO,
  makeWorktree,
  MINUTE,
  seedWorkspaces,
  type WorkspaceSeed
} from '../../components/sidebar/worktree-card-slot-fixture-seeds'
import { seedWorkspaceIdleHostSnapshotForFixtures } from './workspace-idle-host-snapshots'

const DAY = 24 * 60 * MINUTE
const now = Date.now()

// One row per bucket, plus a running, a failed and an unread agent whose colors must stay theirs.
const SEEDS: (WorkspaceSeed & { inputAgo?: number; createdAgo: number })[] = [
  {
    id: 'idle-today',
    name: 'sbgenai#11027 review',
    inputAgo: 35 * MINUTE,
    createdAgo: 2 * DAY,
    agents: [
      { agentType: 'claude', state: 'working', minutesAgo: 1, toolName: 'Edit', toolInput: 'a.ts' }
    ]
  },
  {
    id: 'idle-2d',
    name: 'LGE UK login schedule (FDT-5057)',
    inputAgo: 2 * DAY,
    createdAgo: 3 * DAY,
    agents: [
      {
        agentType: 'codex',
        state: 'done',
        minutesAgo: 30,
        unread: true,
        message: 'Drafted the reply'
      }
    ]
  },
  {
    id: 'idle-4d',
    name: 'soda#5512 review: session token expiry',
    inputAgo: 4 * DAY,
    createdAgo: 5 * DAY,
    agents: [
      {
        agentType: 'claude',
        state: 'done',
        minutesAgo: 80,
        failed: true,
        message: 'Usage limit reached'
      }
    ]
  },
  {
    id: 'idle-bot-9d',
    name: 'co-d deploy flag cleanup',
    createdAgo: 9 * DAY,
    agents: [],
    lastActivityMinutesAgo: 600
  }
]

function Cards(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-0.5 bg-worktree-sidebar py-1.5 text-worktree-sidebar-foreground">
      {SEEDS.map((seed) => (
        <WorktreeCard
          key={seed.id}
          worktree={makeWorktree(seed, now)}
          repo={FIXTURE_REPO}
          isActive={seed.id === 'idle-2d'}
          contentIndent={20}
          flushSurface
          nativeDragEnabled={false}
        />
      ))}
    </div>
  )
}

export const buckets = defineFixture({
  width: 320,
  setup: () => {
    seedWorkspaces(SEEDS, now)
    seedWorkspaceIdleHostSnapshotForFixtures(
      { kind: 'local' },
      {
        inputAt: Object.fromEntries(
          SEEDS.flatMap((seed) => (seed.inputAgo ? [[seed.id, now - seed.inputAgo]] : []))
        ),
        baselineAt: Object.fromEntries(SEEDS.map((seed) => [seed.id, now - seed.createdAgo]))
      }
    )
  },
  render: () => <Cards />
})
