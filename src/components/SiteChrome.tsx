import type { ReactNode } from 'react'

import { SiteFooter } from '@/components/SiteFooter'
import { SiteHeader } from '@/components/SiteHeader'
import type { RoutePath } from '@/lib/router'

export function SiteChrome({
  onNavigate,
  children,
}: {
  onNavigate: (to: RoutePath) => void
  children: ReactNode
}) {
  return (
    <>
      <SiteHeader onNavigate={onNavigate} />
      {children}
      <SiteFooter onNavigate={onNavigate} />
    </>
  )
}

export default SiteChrome
