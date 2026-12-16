import './sidebar-unread.css'

/** Class that draws the blue dot before an unread workspace's title. */
export function sidebarUnreadTitleClassName(isUnread: boolean): string | undefined {
  return isUnread ? 'fork-sidebar-unread-title' : undefined
}
