import type { ReactNode } from 'react'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { Button } from '@/components/ui/button'
import {
  Dialog as ShadcnDialog,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

interface DialogProps {
  title: string
  description?: ReactNode
  /** When omitted, the dialog is mandatory and cannot be closed via button, backdrop, or Escape. */
  onClose?: (() => void) | undefined
  children: ReactNode
}

/** A modal dialog built on shadcn/ui Dialog primitives, open while mounted. */
export function Dialog({ title, description, onClose, children }: DialogProps) {
  const mandatory = !onClose

  return (
    <ShadcnDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose?.()
      }}
    >
      <DialogPortal>
        <DialogOverlay
          className={cn(
            mandatory ? 'bg-card backdrop-blur-none' : 'bg-black/75 supports-backdrop-filter:backdrop-blur-xs',
          )}
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-mandatory={mandatory ? '' : undefined}
          aria-describedby={description ? undefined : undefined}
          onOpenAutoFocus={(event) => {
            const target = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-autofocus]')
            if (target) {
              event.preventDefault()
              target.focus()
            }
          }}
          onEscapeKeyDown={mandatory ? (event) => event.preventDefault() : undefined}
          onPointerDownOutside={mandatory ? (event) => event.preventDefault() : undefined}
          onInteractOutside={mandatory ? (event) => event.preventDefault() : undefined}
          className={cn(
            'fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[min(25rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-2xl border border-border bg-popover p-6 text-sm text-popover-foreground shadow-2xl duration-200 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          )}
        >
          <DialogHeader className={cn('text-left', onClose && 'pr-8')}>
            <DialogTitle className="font-heading text-[1.375rem] leading-tight font-semibold tracking-[-0.015em] text-foreground">
              {title}
            </DialogTitle>
            {description ? (
              <DialogDescription className="text-[0.8125rem] leading-snug text-muted-foreground">
                {description}
              </DialogDescription>
            ) : (
              <DialogDescription className="sr-only">{title}</DialogDescription>
            )}
          </DialogHeader>

          {onClose && (
            <DialogPrimitive.Close data-slot="dialog-close" asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="absolute top-4 right-4 text-muted-foreground hover:bg-moss-selected hover:text-foreground"
                aria-label="Close"
              >
                <XIcon className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          )}

          <div className="flex flex-col gap-4 [&_a:not([data-slot=button]):not([role=menuitem])]:text-primary [&_a:not([data-slot=button]):not([role=menuitem])]:underline [&_a:not([data-slot=button]):not([role=menuitem])]:underline-offset-2">
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </ShadcnDialog>
  )
}
