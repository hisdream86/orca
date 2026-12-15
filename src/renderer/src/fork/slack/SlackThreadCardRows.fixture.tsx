import { defineFixture } from '@/component-fixtures/component-fixture'
import WorktreeCard from '@/components/sidebar/workspace-card/surface/WorktreeCard'
import {
  FIXTURE_REPO,
  makeWorktree,
  seedWorkspaces,
  type WorkspaceSeed
} from '@/components/sidebar/worktree-card-slot-fixture-seeds'
import { slackThreadReference } from '../../../../shared/fork/slack/slack-thread-url'

const now = Date.now()
const thread = (n: number, title?: string) => ({
  ...slackThreadReference(`https://acme.slack.com/archives/C0123ABCD/p17000000001234${n}0`),
  ...(title ? { title } : {})
})
const seeds: WorkspaceSeed[] = [
  {
    id: 'slack-rows-many',
    name: 'deploy-review',
    agents: [
      { agentType: 'claude', state: 'working', minutesAgo: 2, prompt: 'Fix the deploy check' },
      { agentType: 'codex', state: 'done', minutesAgo: 7, message: 'Reviewed the rollout' }
    ]
  },
  {
    id: 'slack-rows-unlabeled',
    name: 'one-thread',
    agents: [{ agentType: 'claude', state: 'done', minutesAgo: 4, message: 'Done' }]
  },
  { id: 'slack-rows-quiet', name: 'no-agents', agents: [] }
]
const linked: Record<string, ReturnType<typeof thread>[]> = {
  'slack-rows-many': [
    thread(1, '#api · deploy review'),
    thread(2, '#incidents · 502s on checkout'),
    thread(3, '#design · sidebar rows'),
    thread(4, '#api · rate limits'),
    thread(5)
  ],
  'slack-rows-unlabeled': [thread(6)],
  'slack-rows-quiet': [thread(7, '#eng · release notes'), thread(8, '#qa · flaky e2e')]
}
const worktrees = seeds.map((seed) => ({
  ...makeWorktree(seed, now),
  linkedItems: linked[seed.id]
}))

function Cards() {
  return (
    <div className="flex flex-col gap-0.5 bg-worktree-sidebar py-1.5 text-worktree-sidebar-foreground">
      {worktrees.map((worktree) => (
        <WorktreeCard
          key={worktree.id}
          worktree={worktree}
          repo={FIXTURE_REPO}
          isActive={false}
          nativeDragEnabled={false}
        />
      ))}
    </div>
  )
}

export const cards = defineFixture({
  width: 300,
  setup: () => seedWorkspaces(seeds, now),
  render: () => <Cards />
})

export const expanded = defineFixture({
  ...cards,
  interact: async (frame) => {
    // Rows mount after the settings store publishes, one commit after first paint.
    await new Promise((resolve) => setTimeout(resolve, 100))
    frame.querySelector<HTMLButtonElement>('[data-slack-thread-card-more]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
})

export const rowMenu = defineFixture({
  ...cards,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    frame
      .querySelector('[data-slack-thread-card-row]')
      ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})
