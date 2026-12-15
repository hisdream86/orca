import type { CardElement } from '@/components/sidebar/workspace-card/template/card-template-compiler'
import type { WorktreeCardController } from '@/components/sidebar/workspace-card/controller/use-worktree-card-controller'
import { SlackThreadCardRows } from './SlackThreadCardRows'

type Parts = Readonly<Record<string, CardElement<WorktreeCardController>>>

/** Seam helper: the card's Agents part also draws the linked Slack threads after its rows. */
export function withForkSlackCardRows<T extends Parts>(parts: T): T {
  const agents = parts.Agents
  if (agents?.kind !== 'inline') {
    return parts
  }
  return {
    ...parts,
    Agents: {
      ...agents,
      render: (props, children, card) => (
        <>
          {agents.render(props, children, card)}
          <SlackThreadCardRows
            workspace={card.worktree}
            // Same offset as the agents, so rows right after the title read as one group.
            className={props.tight === true ? '-mt-1' : 'mt-0'}
          />
        </>
      )
    }
  }
}
