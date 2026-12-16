import { defineFixture } from '@/component-fixtures/component-fixture'
import WorktreeCard from '@/components/sidebar/workspace-card/surface/WorktreeCard'
import {
  FIXTURE_REPO,
  makeWorktree,
  seedWorkspaces,
  type WorkspaceSeed
} from '@/components/sidebar/worktree-card-slot-fixture-seeds'
import { useAppStore } from '@/store'
import { slackThreadReference } from '../../../../shared/fork/slack/slack-thread-url'

const now = Date.now()
const thread = (n: number, title?: string) => ({
  ...slackThreadReference(`https://acme.slack.com/archives/C0123ABCD/p17000000001234${n}0`),
  ...(title ? { title } : {})
})
const seeds: WorkspaceSeed[] = [
  {
    id: 'slack-badge-many',
    name: 'deploy-review',
    agents: [
      { agentType: 'claude', state: 'working', minutesAgo: 2, prompt: 'Fix the deploy check' },
      { agentType: 'codex', state: 'done', minutesAgo: 7, message: 'Reviewed the rollout' }
    ]
  },
  {
    id: 'slack-badge-unlabeled',
    name: 'one-thread',
    agents: [{ agentType: 'claude', state: 'done', minutesAgo: 4, message: 'Done' }]
  },
  { id: 'slack-badge-quiet', name: 'no-agents', agents: [] }
]
const linked: Record<string, ReturnType<typeof thread>[]> = {
  'slack-badge-many': [
    thread(1, '#api · deploy review'),
    thread(2, '#incidents · 502s on checkout'),
    thread(3, 'DM · Dana · 11:40'),
    thread(4, '#api · rate limits'),
    thread(5, '#support-kr · 13:15')
  ],
  'slack-badge-unlabeled': [thread(6)],
  'slack-badge-quiet': [thread(7, '#eng · release notes'), thread(8, '#qa · flaky e2e')]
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
  setup: () => {
    seedWorkspaces(seeds, now)
    // The Slack badge draws with the card's issue badges.
    useAppStore.setState({ worktreeCardProperties: ['status', 'inline-agents', 'issue'] })
  },
  render: () => <Cards />
})

export const open = defineFixture({
  ...cards,
  interact: async (frame) => {
    // The latest hint mounts after the settings store publishes, one commit after first paint.
    await new Promise((resolve) => setTimeout(resolve, 100))
    frame.querySelector<HTMLButtonElement>('[data-slack-reference-badge]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})

export const rowMenu = defineFixture({
  ...cards,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    frame.querySelector<HTMLButtonElement>('[data-slack-reference-badge]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
    document
      .querySelector('[data-slack-thread-row]')
      ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})
