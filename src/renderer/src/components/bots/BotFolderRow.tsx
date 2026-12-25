import { useContext, useId, type PointerEventHandler } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Ellipsis,
  Palette,
  Pencil,
  Plus,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { FolderReview } from './bot-folder-attention'
import { saveFolders, toggleBotFolder } from './bot-folder-storage'
import { reorderFolder, type FolderRow } from './bot-sidebar-folders'
import { cn } from '@/lib/class-names'
import { isSecondaryAppWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { useWindowOwnershipIndex } from '@/lib/workspace/ownership/window-ownership-index'
import { poppedOutBotEntryKeys } from './bot-sidebar-entry-keys'
import { FolderMenuContext, FolderGlyph, movePinByKey, PinItem } from './BotFolderMenu'
import { saveBotPins } from './bot-pins'
import { revealBotSidebarRow } from './reveal-bot-sidebar-row'
import { SectionHeaderCollapseAffordance } from '@/components/sidebar/worktree-list/rows/SectionHeaderCollapseAffordance'
import type { useBotSidebarList } from './use-bot-sidebar-list'
import { BOT_ROW_END_CLASS_NAME } from './BotRowText'
import { BotFolderBranchStem } from './BotFolderBranch'
import { BotFolderNeedsYou } from './BotFolderNeedsYou'
import { BOT_SIDEBAR_ROW_CLASS_NAME } from './BotSidebarRow'
import type { BotSidebarSelectionEntry as Entry } from './use-bot-sidebar-selection'

function FolderActions({ row, context = false }: { row: FolderRow<Entry>; context?: boolean }) {
  const t = useTranslate()
  const menu = useContext(FolderMenuContext)
  if (!menu) {
    return null
  }
  const { folder } = row
  const { pins, manualOrder, edit } = menu
  const pinned = pins?.own?.has(row.id) === true
  // Pinned and unpinned folders each move among their own kind.
  const rootIds = pinned ? pins.listed : menu.rootIds.filter((id) => !pins?.own?.has(id))
  const index = rootIds.indexOf(row.id)
  const shift = (step: number) => {
    const target = rootIds[index + step]
    if (pinned) {
      pins.shift(row.id, step)
    } else if (target) {
      void saveFolders((l) => reorderFolder(l, row.id, target, step > 0, manualOrder))
    }
  }
  const Item = context ? ContextMenuItem : DropdownMenuItem
  const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator
  return (
    <>
      <PinItem id={row.id} Item={Item} />
      <Item onSelect={() => edit({ kind: 'add', folder })}>
        <Plus />
        {t('bots.folders.add', 'Add bots or group chats')}
      </Item>
      <Item onSelect={() => edit({ kind: 'icon', folder })}>
        <Palette />
        {t('bots.folders.icon', 'Change icon')}
      </Item>
      <Item onSelect={() => edit({ kind: 'rename', folder })}>
        <Pencil />
        {t('bots.folders.rename', 'Rename folder')}
      </Item>
      <Separator />
      <Item disabled={index <= 0} onSelect={() => shift(-1)}>
        <ArrowUp />
        {t('bots.folders.up', 'Move up')}
      </Item>
      <Item disabled={index === rootIds.length - 1} onSelect={() => shift(1)}>
        <ArrowDown />
        {t('bots.folders.down', 'Move down')}
      </Item>
      {/* It would also break up the members this window does not show. */}
      {!isSecondaryAppWindow() && (
        <>
          <Separator />
          <Item variant="destructive" onSelect={() => edit({ kind: 'delete', folder })}>
            <Trash2 />
            {t('bots.folders.delete', 'Delete folder')}
          </Item>
        </>
      )}
    </>
  )
}

/** Heads the pinned rows. Folded, it says how many pins it holds and what waits on the owner. */
export function BotPinnedHeader({
  list,
  onReview
}: {
  list: ReturnType<typeof useBotSidebarList>
  onReview: (review: FolderReview, pinned?: boolean) => void
}) {
  const t = useTranslate()
  const { pinned, permissions } = list
  if (!pinned) {
    return null
  }
  const { folded, listed, reached } = pinned
  const toggle = () => saveBotPins(() => ({ folded: !folded }))
  return (
    <div data-bot-pins-header="" className="flex h-7 shrink-0 items-center gap-2 px-3 text-xs">
      <button
        type="button"
        aria-expanded={!folded}
        className="group flex items-center gap-1.5 rounded-sm text-[13px] leading-4 font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={toggle}
      >
        {t('auto.components.sidebar.worktree.list.groups.4aeefc5996', 'Pinned')}
        {folded && <span className="tabular-nums">{listed.length}</span>}
        <SectionHeaderCollapseAffordance collapsed={folded} highlightOnRowHover onToggle={toggle} />
      </button>
      {folded && (
        <BotFolderNeedsYou members={reached} permissions={permissions} onReview={onReview} pinned />
      )}
    </div>
  )
}

export function BotFolderRow({
  row,
  permissions,
  onReview,
  onPointerDown,
  dragging,
  filtered,
  showFilterHint = true
}: {
  row: FolderRow<Entry>
  permissions: ReadonlySet<string>
  onReview: (review: FolderReview) => void
  onPointerDown?: PointerEventHandler<HTMLElement>
  dragging: boolean
  filtered: boolean
  showFilterHint?: boolean
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const sizeId = useId()
  const menu = useContext(FolderMenuContext)
  const { folder, members } = row
  const own = menu?.pins?.own
  const separate = own ? members.filter(({ id }) => own.has(id)) : []
  const asking = separate.length ? members.filter(({ id }) => !own?.has(id)) : members
  const elsewhere = poppedOutBotEntryKeys(members, useWindowOwnershipIndex())
  const unread = folder.folded && members.some((e) => e.home.isUnread)
  const size = members.some((entry) => entry.kind === 'group')
    ? t('bots.folders.items', '{{count}} items', {
        count: members.length,
        defaultValue_one: '{{count}} item'
      })
    : t('bots.folders.size', '{{count}} bots', {
        count: members.length,
        defaultValue_one: '{{count}} bot'
      })
  return (
    <div data-bot-folder={folder.id} className={cn('rounded-lg', dragging && 'opacity-50')}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              BOT_SIDEBAR_ROW_CLASS_NAME,
              BOT_ROW_END_CLASS_NAME.card,
              '@container/bot-folder h-8.5 pt-0 pb-0 worktree-sidebar-card-hover'
            )}
            data-bot-folder-header=""
            data-project-group-header-drag-handle={onPointerDown ? '' : undefined}
            onPointerDown={onPointerDown}
            onClick={() => toggleBotFolder(folder)}
          >
            <span
              className="flex min-w-0 flex-1 items-center gap-1.5"
              title={`${folder.name} · ${size}`}
            >
              <FolderGlyph
                folder={folder}
                className={typeof folder.icon === 'string' ? 'mx-px' : 'size-4.5'}
              />
              <button
                type="button"
                className="pointer-events-none min-w-0 truncate rounded-sm text-left text-[13px] leading-5 font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                aria-expanded={!folder.folded}
                aria-describedby={sizeId}
                onKeyDown={(event) => movePinByKey(event, menu?.pins ?? null, row.id)}
              >
                {folder.name}
                {unread && <span className="sr-only">{t('bots.chats.unread', 'Unread')}</span>}
              </button>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                <span
                  aria-hidden
                  className={
                    elsewhere.size > 0
                      ? 'in-data-[worktree-sidebar-drag-preview]:hidden'
                      : undefined
                  }
                >
                  {members.length.toLocaleString(locale)}
                </span>
                {elsewhere.size > 0 && (
                  // Only the floating copy of a drag shows this: what will really move.
                  <span
                    aria-hidden
                    className="hidden in-data-[worktree-sidebar-drag-preview]:inline"
                  >
                    {(members.length - elsewhere.size).toLocaleString(locale)}
                  </span>
                )}
                <span id={sizeId} className="sr-only">
                  {size}
                </span>
              </span>
              <ChevronDown
                aria-hidden
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                  folder.folded && '-rotate-90'
                )}
              />
              {unread && (
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-foreground" />
              )}
            </span>
            {/* Before the count, so the count stays under the pointer as this appears. Its clicks
                bubble here through the portal; they must not fold the folder. */}
            <div
              className="flex shrink-0 not-can-hover:not-has-focus-visible:sr-only can-hover:w-0 can-hover:overflow-hidden row-end-active:w-auto row-end-active:overflow-visible"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={t('bots.folders.options', 'Options for {{name}}', {
                      name: folder.name
                    })}
                  >
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <FolderActions row={row} />
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <BotFolderNeedsYou members={asking} permissions={permissions} onReview={onReview} />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <FolderActions row={row} context />
        </ContextMenuContent>
      </ContextMenu>
      {!folder.folded && separate.length > 0 && (
        <div className="relative flex flex-wrap gap-x-2 py-1 pl-8 text-xs text-muted-foreground">
          {separate.length < members.length && <BotFolderBranchStem />}
          {t('bots.pins.also', 'Also pinned:')}
          {separate.map((entry) => (
            <Button
              key={entry.id}
              variant="link"
              size="inlineText"
              onClick={() =>
                revealBotSidebarRow({
                  sidebarKey: entry.id,
                  isCurrent: () => true,
                  focusName: true
                })
              }
            >
              {(entry.kind === 'bot' ? entry.bot : entry.group).name}
            </Button>
          ))}
        </div>
      )}
      {!folder.folded && !members.length && (!filtered || showFilterHint) && (
        <div className="pl-3">
          {filtered ? (
            <p className="px-2.5 py-1 text-xs text-muted-foreground">
              {t('bots.options.noneMatch', 'No bots match these filters.')}
            </p>
          ) : (
            <Button
              variant="ghost-muted"
              size="menu"
              className="w-full justify-start text-left"
              onClick={() => menu?.edit({ kind: 'add', folder })}
            >
              <Plus className="size-3.5" />
              <span className="min-w-0 truncate">
                {t('bots.folders.add', 'Add bots or group chats')}
              </span>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
