import { type ReactNode, useEffect, useState } from 'react'

import { BrandLogo } from '@/components/BrandMark'
import type { ChatSummary } from './contracts.ts'
import { CloseIcon, NewChatIcon, SearchIcon, TrashIcon } from './icons.tsx'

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

export function Sidebar({ chats, activeId, drawer = false, onNew, onOpen, onDelete, onClose, footer }: SidebarProps) {
  const [query, setQuery] = useState('')
  const showSearch = Boolean(chats && (drawer ? chats.length > 0 : chats.length >= SEARCH_FROM))
  const trimmed = showSearch ? query.trim() : ''
  const filtered = chats?.filter((chat) => chat.title.toLowerCase().includes(trimmed.toLowerCase())) ?? []
  useEffect(() => {
    if (!showSearch) setQuery('')
  }, [showSearch])

  return (
    <nav className="sidebar" aria-label="Chats">
      <div className="sidebar-header">
        {/* The logo starts a new chat, as a brand mark does in most chat apps. */}
        <button type="button" className="brand brand-button" onClick={onNew} aria-label="HomoeoLM">
          <BrandLogo className="brand-logo" />
        </button>
        <div className="sidebar-tools">
          <button type="button" className="icon-button sidebar-close" onClick={onClose} aria-label="Close chats">
            <CloseIcon />
          </button>
        </div>
      </div>

      <div className="sidebar-actions">
        <button type="button" className="button button-outline new-chat" onClick={onNew}>
          <NewChatIcon /> New chat
        </button>
        {showSearch && (
          <label className="sidebar-search">
            <SearchIcon />
            <span className="visually-hidden">Search chats</span>
            <input
              type="search"
              value={query}
              placeholder="Search chats"
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                className="icon-button sidebar-search-clear"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                <CloseIcon />
              </button>
            )}
          </label>
        )}
      </div>

      <div className="sidebar-chats">
        {chats === null ? (
          <p className="sidebar-empty" role="status">
            Loading chats…
          </p>
        ) : chats.length === 0 ? (
          <p className="sidebar-empty">Your chats will appear here.</p>
        ) : filtered.length === 0 ? (
          <p className="sidebar-empty">No chats match “{trimmed}”.</p>
        ) : (
          groupByAge(filtered).map(({ label, chats: group }) => (
            <section key={label} className="chat-group" aria-label={label}>
              <h2 className="eyebrow chat-group-label">{label}</h2>
              <ul className="chat-list">
                {group.map((chat) => (
                  <li key={chat.id} className="chat-item" data-active={chat.id === activeId || undefined}>
                    <button
                      type="button"
                      className="chat-link"
                      onClick={() => onOpen(chat.id)}
                      aria-current={chat.id === activeId ? 'page' : undefined}
                    >
                      {chat.title}
                    </button>
                    <button
                      type="button"
                      className="icon-button chat-delete"
                      onClick={() => onDelete(chat.id)}
                      aria-label={`Delete “${chat.title}”`}
                    >
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      {footer && <div className="sidebar-footer">{footer}</div>}
    </nav>
  )
}

const DAY = 24 * 60 * 60 * 1000

/** Group saved chats by age: Today, Yesterday, Previous 7 days, Older. */
export function groupByAge(chats: readonly ChatSummary[], now: Date | number = new Date()): { label: string; chats: ChatSummary[] }[] {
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
