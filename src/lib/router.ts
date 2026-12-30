import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export type RoutePath = '/' | '/billing' | '/privacy' | '/terms'

export function normalizeRoute(pathname: string): RoutePath {
  const cleaned = pathname.replace(/\/+/g, '/').replace(/\/+$/, '') || '/'
  if (cleaned === '/billing') return '/billing'
  if (cleaned === '/privacy') return '/privacy'
  if (cleaned === '/terms') return '/terms'
  return '/'
}

const ROUTE_META: Record<RoutePath, { title: string; description: string; canonical: string }> = {
  '/': {
    title: 'HomoeoLM — AI for Homoeopathy',
    description:
      'A reference tool built on classical homoeopathic materia medica and repertories.',
    canonical: 'https://homoeolm.com',
  },
  '/billing': {
    title: 'Plans & Billing · HomoeoLM',
    description: 'Manage your HomoeoLM Free or Pro subscription.',
    canonical: 'https://homoeolm.com/billing',
  },
  '/privacy': {
    title: 'Privacy Policy · HomoeoLM',
    description: 'Privacy Policy for HomoeoLM.',
    canonical: 'https://homoeolm.com/privacy',
  },
  '/terms': {
    title: 'Terms of Use · HomoeoLM',
    description: 'Terms of Use for HomoeoLM.',
    canonical: 'https://homoeolm.com/terms',
  },
}

export function useRoute() {
  const [route, setRoute] = useState<RoutePath>(() => normalizeRoute(window.location.pathname))
  const firstRender = useRef(true)

  useEffect(() => {
    const previousRestoration = 'scrollRestoration' in window.history ? window.history.scrollRestoration : null
    if (previousRestoration) window.history.scrollRestoration = 'manual'
    const onPopState = () => {
      setRoute(normalizeRoute(window.location.pathname))
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      if (previousRestoration) window.history.scrollRestoration = previousRestoration
    }
  }, [])

  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [route])

  useEffect(() => {
    const meta = ROUTE_META[route]
    document.title = meta.title
    const desc = document.querySelector('meta[name="description"]')
    if (desc) desc.setAttribute('content', meta.description)
    const canonical = document.querySelector('link[rel="canonical"]')
    if (canonical) canonical.setAttribute('href', meta.canonical)
    const ogTitle = document.querySelector('meta[property="og:title"]')
    if (ogTitle) ogTitle.setAttribute('content', meta.title)
    const ogDesc = document.querySelector('meta[property="og:description"]')
    if (ogDesc) ogDesc.setAttribute('content', meta.description)
    const ogUrl = document.querySelector('meta[property="og:url"]')
    if (ogUrl) ogUrl.setAttribute('content', meta.canonical)
  }, [route])

  const navigate = useCallback((to: RoutePath) => {
    if (normalizeRoute(window.location.pathname) === to) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    window.history.pushState({}, '', to)
    setRoute(to)
  }, [])

  return { route, navigate }
}
