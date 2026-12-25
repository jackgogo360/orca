import type React from 'react'
import { cn } from '@/lib/class-names'

/** The guide sits under the folder's icon; the elbow meets the middle of a two-line row's picture. */
const RAIL = 'absolute start-4.5 border-worktree-sidebar-foreground/20'

/** One row filed in an open folder, with its piece of the guide. The last row's guide ends at its picture. */
export function BotFolderBranch({
  folderId,
  last,
  children
}: {
  /** Left out for a row in no folder, which draws no guide. */
  folderId: string | undefined
  last: boolean
  children: React.ReactNode
}) {
  if (folderId === undefined) {
    return children
  }
  return (
    <div data-bot-parent-folder={folderId} className="relative pl-4">
      {children}
      <span aria-hidden className="pointer-events-none absolute inset-0">
        <span className={cn(RAIL, 'top-0 h-6 w-1.5 border-b', last && 'rounded-es-md border-s')} />
        {last ? null : <span className={cn(RAIL, 'inset-y-0 border-s')} />}
      </span>
    </div>
  )
}

/** Carries the guide past a line between the folder's header and its first row. */
export function BotFolderBranchStem() {
  return <span aria-hidden className={cn(RAIL, 'pointer-events-none inset-y-0 border-s')} />
}
