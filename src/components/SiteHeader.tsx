import type { MouseEvent } from 'react'

import { BrandLogo } from '@/components/BrandMark'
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
        className="inline-flex min-w-0 max-w-full items-center rounded-lg no-underline outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--hr-accent)]"
      >
        <BrandLogo className="h-6.5 w-auto" />
      </a>

      <a
        href="/"
        onClick={handleHome}
        className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--hr-border)] bg-[var(--hr-surface-raised)] px-3.5 text-[13.5px] font-medium text-[var(--hr-text)] no-underline transition-colors hover:border-[var(--hr-border-strong)] hover:bg-[var(--hr-surface)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--hr-accent)] forced-colors:border-[ButtonText]"
      >
        Open chat
      </a>
    </header>
  )
}
