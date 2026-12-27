import { SiteFooter } from '@/components/SiteFooter'
import { SiteHeader } from '@/components/SiteHeader'
import { useRoute } from '@/lib/router'
import { BillingPage } from '@/pages/BillingPage'
import { PrivacyPage } from '@/pages/PrivacyPage'
import { TermsPage } from '@/pages/TermsPage'
import ChatApp from '@/web/App.tsx'

export function App() {
  const { route, navigate } = useRoute()

  if (route === '/') {
    return <ChatApp onNavigate={navigate} />
  }

  return (
    <>
      <SiteHeader onNavigate={navigate} />

      {route === '/billing' ? (
        <BillingPage onNavigate={navigate} />
      ) : route === '/privacy' ? (
        <PrivacyPage />
      ) : (
        <TermsPage onNavigate={navigate} />
      )}

      <SiteFooter onNavigate={navigate} />
    </>
  )
}
