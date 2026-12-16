import type React from 'react'

type TitleCard = {
  readonly showProjectName?: boolean
  readonly worktree: { readonly isUnread: boolean }
  readonly repo?: { readonly displayName: string } | null
}

/** In the Unread group a row sits outside its project, so its title is followed by the project's name. */
export function withSidebarUnreadProjectName(
  card: TitleCard,
  title: React.ReactElement
): React.ReactElement {
  const name = card.showProjectName && card.worktree.isUnread ? card.repo?.displayName : undefined
  if (!name) {
    return title
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {title}
      <span
        className="max-w-[40%] shrink-0 truncate text-[11px] leading-4 text-muted-foreground"
        data-fork-sidebar-unread-project=""
      >
        {name}
      </span>
    </span>
  )
}
