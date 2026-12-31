import type { CSSProperties, ReactNode } from 'react'

import { cn } from '@/lib/utils'
import type { AnswerRatings } from './contracts.ts'
import type { Conversation } from './conversation.ts'
import type { ChatLibrary } from './library.ts'

export const SIDEBAR_STYLE = { '--sidebar-width': '17.5rem' } as CSSProperties

export interface DeletedChat {
  chat: Conversation
  library: ChatLibrary
  open: boolean
  ratings?: Record<number, AnswerRatings> | undefined
}

export function SidebarSlot({
  drawer,
  open,
  children,
}: {
  drawer: boolean
  open: boolean
  children: ReactNode
}) {
  return (
    <div
      data-sidebar-slot=""
      inert={drawer && !open}
      aria-hidden={(drawer && !open) || undefined}
      className={cn(
        'flex shrink-0',
        drawer
          ? cn(
              'fixed inset-y-0 left-0 z-30 w-[min(17.5rem,calc(100vw-3rem))] transition-[transform,opacity]',
              open
                ? 'translate-x-0 opacity-100 shadow-2xl duration-300 ease-[var(--ease-standard)]'
                : 'pointer-events-none -translate-x-full opacity-0 duration-200 ease-[var(--ease-exit)]',
            )
          : 'w-[17.5rem]',
      )}
    >
      {children}
    </div>
  )
}
