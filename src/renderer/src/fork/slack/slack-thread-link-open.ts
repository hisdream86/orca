import type { MouseEvent } from 'react'
import { parseSlackThreadUrl } from '../../../../shared/fork/slack/slack-thread-url'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function isSlackThreadLink(url: string): boolean {
  return parseSlackThreadUrl(url) !== null
}

/** Prefers the Slack app; otherwise the system browser, whose Slack page hands off to the app. */
export async function openSlackThreadLink(url: string, worktreeId?: string | null): Promise<void> {
  const openInApp = window.orcaFork?.slack.openThreadInApp
  if (openInApp && (await openInApp(url).catch(() => false))) {
    return
  }
  openAppHttpLink(url, { worktreeId, destination: 'system' })
}

/** Seam helper: true when it took the click, because Slack's web client needs its own sign-in. */
export function openSlackThreadLinkFromClick(
  url: string,
  worktreeId: string | undefined,
  event: MouseEvent,
  beforeOpen?: () => void
): boolean {
  if (!isSlackThreadLink(url)) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  beforeOpen?.()
  void openSlackThreadLink(url, worktreeId)
  return true
}
