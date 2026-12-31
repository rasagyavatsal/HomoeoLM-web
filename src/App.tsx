import { Suspense, lazy } from 'react'

import { useRoute } from '@/lib/router'

const ChatApp = lazy(() => import('@/web/App.tsx'))
const SiteChrome = lazy(() => import('@/components/SiteChrome'))
const BillingPage = lazy(() => import('@/pages/BillingPage').then((m) => ({ default: m.BillingPage })))
const PrivacyPage = lazy(() => import('@/pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })))
const TermsPage = lazy(() => import('@/pages/TermsPage').then((m) => ({ default: m.TermsPage })))

export function App() {
  const { route, navigate } = useRoute()

  if (route === '/') {
    return (
      <Suspense fallback={null}>
        <ChatApp onNavigate={navigate} />
      </Suspense>
    )
  }

  return (
    <Suspense fallback={null}>
      <SiteChrome onNavigate={navigate}>
        {route === '/billing' ? (
          <BillingPage onNavigate={navigate} />
        ) : route === '/privacy' ? (
          <PrivacyPage />
        ) : (
          <TermsPage onNavigate={navigate} />
        )}
      </SiteChrome>
    </Suspense>
  )
}
