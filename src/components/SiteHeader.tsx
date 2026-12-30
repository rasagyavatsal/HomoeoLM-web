import type { MouseEvent } from 'react'

import { BrandLogo } from '@/components/BrandMark'
import { Button } from '@/components/ui/button'
import type { RoutePath } from '@/lib/router'

interface SiteHeaderProps {
  onNavigate: (to: RoutePath) => void
}

export function SiteHeader({ onNavigate }: SiteHeaderProps) {
  const handleHome = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    onNavigate('/')
  }

  return (
    <header className="relative z-20 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4.5 md:px-8">
      <a
        href="/"
        onClick={handleHome}
        aria-label="HomoeoLM"
        className="inline-flex max-w-full min-w-0 items-center rounded-lg no-underline outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <BrandLogo className="h-6.5 w-auto" />
      </a>

      <Button
        asChild
        variant="outline"
        className="h-10 shrink-0 rounded-[10px] border-border bg-popover px-3.5 text-[13.5px] font-medium text-foreground no-underline hover:border-moss-border-strong hover:bg-card focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring dark:border-border dark:bg-popover dark:hover:bg-card forced-colors:border-[ButtonText]"
      >
        <a href="/" onClick={handleHome}>
          Open chat
        </a>
      </Button>
    </header>
  )
}
