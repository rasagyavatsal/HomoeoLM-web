import { type ReactNode, useEffect, useState } from 'react'
import { SearchIcon, SquarePenIcon, Trash2Icon, XIcon } from 'lucide-react'

import { BrandLogo } from '@/components/BrandMark'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import {
  Sidebar as ShadcnSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarSeparator,
} from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'
import type { ChatSummary } from './contracts.ts'

interface SidebarProps {
  /** Saved chats, newest first; null while they load. */
  chats: readonly ChatSummary[] | null
  activeId: string
  drawer?: boolean
  onNew: () => void
  onOpen: (id: string) => void
  onDelete: (id: string) => void
  onClose: () => void
  /** The guest or account profile. */
  footer?: ReactNode
}

// Wide screens show search from the 6th chat; phones/drawers show it from the first.
const SEARCH_FROM = 6

export function Sidebar({
  chats,
  activeId,
  drawer = false,
  onNew,
  onOpen,
  onDelete,
  onClose,
  footer,
}: SidebarProps) {
  const [query, setQuery] = useState('')
  const showSearch = Boolean(chats && (drawer ? chats.length > 0 : chats.length >= SEARCH_FROM))
  const trimmed = showSearch ? query.trim() : ''
  const filtered = chats?.filter((chat) => chat.title.toLowerCase().includes(trimmed.toLowerCase())) ?? []

  useEffect(() => {
    if (!showSearch) setQuery('')
  }, [showSearch])

  return (
    <ShadcnSidebar
      collapsible="none"
      className="h-full w-full min-w-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <nav aria-label="Chats" className="flex h-full min-w-0 flex-1 flex-col">
        <SidebarHeader className="gap-2 p-0">
          <div className="flex min-h-14 items-center justify-between py-2 pr-2 pl-4">
            {/* The logo starts a new chat, as a brand mark does in most chat apps. */}
            <Button
              type="button"
              variant="ghost"
              onClick={onNew}
              aria-label="HomoeoLM"
              className="h-auto rounded-md px-0 py-1 text-foreground hover:bg-transparent hover:opacity-90 dark:hover:bg-transparent [&_svg:not([class*='size-'])]:h-[1.45rem] [&_svg:not([class*='size-'])]:w-auto"
            >
              <BrandLogo className="block h-[1.45rem] w-auto" />
            </Button>
            {drawer && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onClose}
                aria-label="Close chats"
                className="text-muted-foreground hover:bg-moss-hover hover:text-foreground"
              >
                <XIcon className="size-5" />
              </Button>
            )}
          </div>

          <div className="flex flex-col gap-2 px-3 pt-1 pb-3">
            <Button
              type="button"
              variant="outline"
              onClick={onNew}
              className="h-9 w-full justify-start gap-2 rounded-[10px] border-moss-primary-border bg-moss-primary-soft px-3 text-[0.8125rem] font-medium text-primary shadow-none hover:border-moss-primary-border hover:bg-moss-primary-soft-hover hover:text-primary dark:border-moss-primary-border dark:bg-moss-primary-soft dark:hover:bg-moss-primary-soft-hover"
            >
              <SquarePenIcon className="size-4" />
              New chat
            </Button>

            {showSearch && (
              <InputGroup className="h-9 rounded-[10px] border-border bg-moss-raised shadow-none focus-within:border-primary focus-within:ring-0 has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:border-primary has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-0 dark:bg-moss-raised">
                <InputGroupAddon align="inline-start" className="pl-3 text-moss-subtle">
                  <SearchIcon className="size-4" />
                </InputGroupAddon>
                <label htmlFor="sidebar-search" className="sr-only">
                  Search chats
                </label>
                <InputGroupInput
                  id="sidebar-search"
                  type="search"
                  value={query}
                  placeholder="Search chats"
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-9 px-1 text-[0.8125rem] text-foreground placeholder:text-moss-subtle md:text-[0.8125rem] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                />
                {query && (
                  <InputGroupAddon align="inline-end" className="pr-1">
                    <InputGroupButton
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="size-7 text-muted-foreground hover:bg-moss-hover hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>
            )}
          </div>
        </SidebarHeader>

        <SidebarContent className="gap-0 px-2 pb-4">
          {chats === null ? (
            <div role="status" className="flex flex-col gap-1 px-1 py-2">
              <span className="sr-only">Loading chats…</span>
              <SidebarMenuSkeleton />
              <SidebarMenuSkeleton />
              <SidebarMenuSkeleton />
              <SidebarMenuSkeleton />
            </div>
          ) : chats.length === 0 ? (
            <Empty className="flex-none items-start justify-start border-0 p-3 text-left">
              <EmptyDescription className="text-[0.8125rem] text-moss-subtle">
                Your chats will appear here.
              </EmptyDescription>
            </Empty>
          ) : filtered.length === 0 ? (
            <Empty className="flex-none items-start justify-start border-0 p-3 text-left">
              <EmptyDescription className="text-[0.8125rem] text-moss-subtle">
                No chats match “{trimmed}”.
              </EmptyDescription>
            </Empty>
          ) : (
            groupByAge(filtered).map(({ label, chats: group }, groupIndex) => (
              <section key={label} aria-label={label} className={cn(groupIndex > 0 && 'mt-4')}>
                <SidebarGroup className="p-0">
                  <SidebarGroupLabel
                    asChild
                    className="h-auto px-3 pt-2 pb-1 text-xs font-semibold tracking-[0.06em] uppercase text-primary"
                  >
                    <h2>{label}</h2>
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu className="gap-0.5">
                      {group.map((chat) => {
                        const isActive = chat.id === activeId
                        return (
                          <SidebarMenuItem
                            key={chat.id}
                            data-active={isActive || undefined}
                            className="animate-fade-in-item"
                          >
                            <SidebarMenuButton
                              type="button"
                              isActive={isActive}
                              onClick={() => onOpen(chat.id)}
                              aria-current={isActive ? 'page' : undefined}
                              className="h-auto rounded-[10px] py-2 pr-10 pl-3 text-[0.8125rem] text-sidebar-foreground transition-colors group-has-data-[sidebar=menu-action]/menu-item:pr-10 hover:bg-moss-hover hover:text-sidebar-foreground data-[active=true]:bg-moss-selected data-[active=true]:font-normal data-[active=true]:text-sidebar-foreground"
                            >
                              <span className="truncate">{chat.title}</span>
                            </SidebarMenuButton>
                            <SidebarMenuAction
                              type="button"
                              showOnHover={!drawer}
                              onClick={() => onDelete(chat.id)}
                              aria-label={`Delete “${chat.title}”`}
                              className={cn(
                                'top-1/2 right-1.5 size-7 -translate-y-1/2 rounded-[8px] text-muted-foreground transition-[opacity,color,background-color] hover:bg-moss-hover hover:text-destructive peer-data-[size=default]/menu-button:top-1/2 peer-data-[active=true]/menu-button:opacity-100 [@media(hover:none)]:opacity-75',
                                drawer && 'opacity-75',
                              )}
                            >
                              <Trash2Icon className="size-4" />
                            </SidebarMenuAction>
                          </SidebarMenuItem>
                        )
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              </section>
            ))
          )}
        </SidebarContent>

        {footer && (
          <>
            <SidebarSeparator className="mx-0" />
            <SidebarFooter className="gap-2 px-4 pt-3 pb-4">{footer}</SidebarFooter>
          </>
        )}
      </nav>
    </ShadcnSidebar>
  )
}

const DAY = 24 * 60 * 60 * 1000

/** Group saved chats by age: Today, Yesterday, Previous 7 days, Older. */
export function groupByAge(
  chats: readonly ChatSummary[],
  now: Date | number = new Date(),
): { label: string; chats: ChatSummary[] }[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const today = startOfToday.getTime()
  const yesterday = today - DAY
  const week = today - 6 * DAY

  const groups: Record<string, ChatSummary[]> = { Today: [], Yesterday: [], 'Previous 7 days': [], Older: [] }
  for (const chat of chats) {
    const bucket =
      chat.updatedAt >= today
        ? 'Today'
        : chat.updatedAt >= yesterday
          ? 'Yesterday'
          : chat.updatedAt >= week
            ? 'Previous 7 days'
            : 'Older'
    groups[bucket]!.push(chat)
  }
  return Object.entries(groups)
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => ({ label, chats: items }))
}
