import { useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useFolderAttention, type FolderReview } from './bot-folder-attention'
import type { BotSidebarSelectionEntry as Entry } from './use-bot-sidebar-selection'

/** How many decisions wait on the owner; pressing it opens the next one. A narrow header keeps only the number. */
export function BotFolderNeedsYou({
  members,
  permissions,
  onReview,
  pinned = false
}: {
  /** Those whose decisions no separate pinned row shows. */
  members: Entry[]
  permissions: ReadonlySet<string>
  onReview: (review: FolderReview, pinned?: boolean) => void
  pinned?: boolean
}) {
  const t = useTranslate()
  const labelRef = useRef<HTMLSpanElement>(null)
  const [tipOpen, setTipOpen] = useState(false)
  const { count, waiting } = useFolderAttention(members, permissions, pinned)
  if (!count) {
    return null
  }
  const label =
    count === 1
      ? t('bots.folders.one', '1 needs you')
      : t('bots.folders.many', '{{count}} need you', { count })
  return (
    // Only names the control where its label is hidden.
    <Tooltip
      open={tipOpen}
      onOpenChange={(open) => setTipOpen(open && labelRef.current?.offsetWidth === 0)}
    >
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="-mr-1 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-xs font-medium whitespace-nowrap text-status-warning-text tabular-nums outline-none hover:bg-status-warning-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onReview(waiting(), pinned)
          }}
        >
          <CircleAlert aria-hidden className="size-3.5 shrink-0" />
          <span ref={labelRef} className="@max-[16.25rem]/bot-folder:hidden">
            {label}
          </span>
          <span className="hidden @max-[16.25rem]/bot-folder:inline">{count}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
