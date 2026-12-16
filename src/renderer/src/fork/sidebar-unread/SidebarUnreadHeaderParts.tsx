import React from 'react'
import { isForkUnreadGroupKey } from '../../../../shared/fork/sidebar-unread/sidebar-unread-group'
import './sidebar-unread.css'

/** What the Unread header draws in place of a section glyph, and its blue title with the count; null for other headers. */
export function getSidebarUnreadHeaderParts(
  row: { readonly key: string; readonly count: number },
  label: string
): { glyph: React.ReactNode; title: React.ReactNode } | null {
  if (!isForkUnreadGroupKey(row.key)) {
    return null
  }
  return {
    glyph: (
      <div className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
        <span data-fork-sidebar-unread-dot="" />
      </div>
    ),
    title: (
      <span className="text-unread">
        {label}
        <span className="ml-1.5 tabular-nums">{row.count}</span>
      </span>
    )
  }
}
