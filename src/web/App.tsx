import {
  type ReactNode,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { MenuIcon, XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import type { RoutePath } from '@/lib/router'
import type { BillingStatus, ClientConfig } from './contracts.ts'
import { AccountControls } from './AccountControls.tsx'
import { type Account, type AuthClient, authErrorMessage, connectAuth, preloadAuthCore } from './auth.ts'
import { Composer, type ComposerHandle } from './Composer.tsx'
import { errorMessage, getJson, warmup } from './http.ts'
import {
  AccountLibrary,
  type ChatLibrary,
  LocalLibrary,
  moveIntoAccount,
  openChat,
  pendingAnswer,
} from './library.ts'
import { MossPixels } from './MossPixels.tsx'
import { Sidebar } from './Sidebar.tsx'
import { type DeletedChat, SIDEBAR_STYLE, SidebarSlot } from './SidebarSlot.tsx'
import { Welcome } from './Welcome.tsx'

const Workspace = lazy(() => import('./Workspace.tsx'))
const AuthDialog = lazy(() => import('./AuthDialog.tsx').then((m) => ({ default: m.AuthDialog })))
const VerifyEmailDialog = lazy(() => import('./AuthDialog.tsx').then((m) => ({ default: m.VerifyEmailDialog })))
const Dialog = lazy(() => import('./Dialog.tsx').then((m) => ({ default: m.Dialog })))

type SessionKind = 'guest' | 'anonymous' | 'unverified' | 'verified'

function sessionOf(account: Account | null): { kind: SessionKind; key: string; uid?: string } {
  if (!account) return { kind: 'guest', key: 'guest' }
  if (account.anonymous) return { kind: 'anonymous', key: `anon:${account.uid}`, uid: account.uid }
  if (account.verified) return { kind: 'verified', key: `verified:${account.uid}`, uid: account.uid }
  return { kind: 'unverified', key: `unverified:${account.uid}`, uid: account.uid }
}

interface NoticeState {
  text: string
  restorable?: boolean
  count: number
}

interface ChatAppProps {
  onNavigate?: (to: RoutePath) => void
}

export default function App({ onNavigate }: ChatAppProps = {}) {
  const local = useMemo(() => new LocalLibrary(), [])
  const [auth, setAuth] = useState<AuthClient | null>(null)
  /** Undefined until it is known whether someone is signed in. */
  const [account, setAccount] = useState<Account | null | undefined>(undefined)
  const [library, setLibrary] = useState<ChatLibrary | null>(null)
  const [billingEnabled, setBillingEnabled] = useState(false)
  const [billing, setBilling] = useState<BillingStatus | null>(null)
  const [configError, setConfigError] = useState(false)
  const [configAttempt, setConfigAttempt] = useState(0)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [workspaceKey, setWorkspaceKey] = useState(0)
  const [draft, setDraft] = useState('')
  const [authOpen, setAuthOpen] = useState(false)
  const deletedRef = useRef<DeletedChat | null>(null)
  const previousSession = useRef<{ kind: SessionKind; key: string; uid?: string } | null>(null)
  const accountRef = useRef<Account | null | undefined>(account)
  accountRef.current = account
  const authRef = useRef<AuthClient | null>(auth)
  authRef.current = auth

  const notify = useCallback((text: string, restorable = false) => {
    setNotice((prev) => ({ text, restorable, count: (prev?.count ?? 0) + 1 }))
  }, [])

  const dismissNotice = useCallback(() => {
    setNotice((prev) => {
      if (prev?.restorable) deletedRef.current = null
      return null
    })
  }, [])

  const lastWarmupAt = useRef(0)
  const warmOnFocus = useCallback(() => {
    const current = accountRef.current
    if (current === undefined) return
    const client = authRef.current
    if (client && (!current || current.anonymous || !current.verified)) return
    const now = Date.now()
    if (lastWarmupAt.current && now - lastWarmupAt.current < 30_000) return
    lastWarmupAt.current = now
    if (!client) {
      void warmup()
      return
    }
    void client
      .token(current?.uid)
      .then((token) => warmup(token))
      .catch(() => {
        lastWarmupAt.current = 0
      })
  }, [])

  // Fail closed when `/api/config` cannot be reached so sign-in cannot be bypassed by blocking config.
  useEffect(() => {
    let active = true
    let unsubscribe = () => {}
    setConfigError(false)
    preloadAuthCore()
    getJson<ClientConfig>('/api/config')
      .then(async ({ auth: config, billingEnabled: billed }) => {
        if (!active) return
        setBillingEnabled(Boolean(billed))
        if (!config) {
          setAuth(null)
          setAccount(null)
          return
        }
        const client = await connectAuth(config)
        if (!active) return
        setAuth(client)
        unsubscribe = client.subscribe((next) => {
          if (!active) return
          // Firebase also reports sign-outs and account switches made in other tabs.
          // Clear private state in the same render that changes the visible account.
          const previous = accountRef.current
          if (previous && !previous.anonymous && previous.uid !== next?.uid) {
            setDraft('')
            setBilling(null)
            setNotice(null)
            deletedRef.current = null
          }
          setAccount(next)
        })
      })
      .catch(() => {
        if (!active) return
        setConfigError(true)
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [configAttempt])

  const refreshBilling = useCallback(async () => {
    const client = authRef.current
    const current = accountRef.current
    if (!client || !current || current.anonymous || !current.verified) {
      setBilling(null)
      return
    }
    try {
      const token = await client.token(current.uid)
      const status = await getJson<BillingStatus>('/api/billing/status', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (accountRef.current?.uid === current.uid) {
        setBilling(status)
        if (status.enabled) setBillingEnabled(true)
      }
    } catch {
      // Billing status is best-effort inside the chat menu.
    }
  }, [])

  // A token refresh can replace the account object in the middle of a guest merge.
  // Only a change of identity or verification state should cancel the library load.
  const session = account === undefined ? null : sessionOf(account)
  useLayoutEffect(() => {
    if (!session) return
    if (!auth) {
      setLibrary(local)
      return
    }
    const from = previousSession.current
    previousSession.current = session

    let active = true

    const apply = async () => {
      if (session.kind === 'guest' || session.kind === 'anonymous') {
        const fresh = from?.kind === 'verified' || from?.kind === 'unverified'
        if (fresh) {
          openChat.set(null)
          pendingAnswer.clear()
          setWorkspaceKey((key) => key + 1)
        }
        if (active) setLibrary(null)
        return
      }

      if (session.kind === 'unverified') {
        const fresh = from !== null && from.kind !== 'anonymous' && from.kind !== 'guest'
        if (fresh) {
          if (from.uid !== session.uid) {
            openChat.set(null)
            pendingAnswer.clear()
          }
          setWorkspaceKey((key) => key + 1)
        }
        if (active) setLibrary(null)
        return
      }

      // session.kind === 'verified'
      const pendingMerge = auth.pendingMergeToken()
      const switchedAccount = from !== null && from.uid !== session.uid
      if (switchedAccount) {
        const pendingId = pendingAnswer.get(from.uid)?.id
        const remembered = openChat.get()
        if (
          from.kind === 'verified' ||
          from.kind === 'unverified' ||
          (pendingId && pendingId === remembered)
        ) {
          openChat.set(null)
        }
        pendingAnswer.clear()
      }
      const fresh = from !== null && from.kind !== 'anonymous' && from.uid !== session.uid
      if (fresh) setWorkspaceKey((key) => key + 1)
      setLibrary(null)
      const remote = new AccountLibrary(() => auth.token(session.uid))
      if (pendingMerge) {
        try {
          await remote.merge(pendingMerge)
          auth.clearPendingMergeToken(pendingMerge)
        } catch {
          if (active) notify('Your guest chats could not be moved into your account.')
        }
      }
      if (!active) return
      const failed = await moveIntoAccount(local, remote)
      if (!active) return
      setLibrary(remote)
      if (failed) {
        notify(`${failed === 1 ? 'One chat' : `${failed} chats`} on this device could not be moved into your account.`)
      }
    }

    void apply()
    return () => {
      active = false
    }
  }, [session?.key, auth, local, notify])

  // Automatically re-check verification when returning to this tab.
  const unverifiedUid = account && !account.anonymous && !account.verified ? account.uid : undefined
  useEffect(() => {
    if (!unverifiedUid || !auth) return
    const check = () => {
      if (document.visibilityState === 'visible') auth.refresh().catch(() => {})
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [unverifiedUid, auth])

  // Refresh billing status whenever a verified user signs in or returns to this tab.
  const verifiedUid = account && !account.anonymous && account.verified ? account.uid : undefined
  useEffect(() => {
    if (!verifiedUid || !auth) {
      setBilling(null)
      return
    }
    void refreshBilling()
    const check = () => {
      if (document.visibilityState === 'visible') void refreshBilling()
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [verifiedUid, auth, refreshBilling])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(dismissNotice, 8000)
    return () => clearTimeout(timer)
  }, [notice, dismissNotice])

  const signOut = () => {
    deletedRef.current = null
    openChat.set(null)
    pendingAnswer.clear()
    setDraft('')
    setAuthOpen(false)
    auth?.signOut().catch((error: unknown) => notify(`Signing out failed. ${errorMessage(error)}`))
  }

  const resendVerification = () => {
    auth
      ?.sendVerification()
      .then(() => notify(`A new verification link was sent to ${account?.email ?? 'your email address'}.`))
      .catch((error: unknown) => notify(authErrorMessage(error) ?? 'The link could not be sent. Please try again.'))
  }

  // An unverified account has no remote-only library yet, but can still be deleted.
  const deleteAccount = async () => {
    if (!auth || !account) return
    await new AccountLibrary(() => auth.token(account.uid)).deleteAccount()
    if (accountRef.current?.uid !== account.uid) return
    deletedRef.current = null
    openChat.set(null)
    pendingAnswer.clear()
    setDraft('')
    setAuthOpen(false)
    await auth.signOut().catch(() => {})
    notify('Your account and its chats were deleted.')
  }

  const getToken = useCallback(async (): Promise<string | null> => {
    const client = authRef.current
    if (!client || !verifiedUid) return null
    try {
      return await client.token(verifiedUid)
    } catch {
      return null
    }
  }, [verifiedUid])

  const drawer = useMediaQuery('(max-width: 52rem)')
  const [restoreSignal, setRestoreSignal] = useState(0)

  const handleUndoDelete = useCallback(() => {
    // Clear the toast without clearing deletedRef — Workspace consumes it on restoreSignal.
    setNotice(null)
    setRestoreSignal((count) => count + 1)
  }, [])

  const signedOut = Boolean(auth && account !== undefined && (account === null || account.anonymous))
  const mustVerify = Boolean(auth && account && !account.anonymous && !account.verified)
  const authLoading = !configError && account === undefined
  const signedIn = !configError && !authLoading && !signedOut && !mustVerify

  useEffect(() => {
    if (!signedOut) setAuthOpen(false)
  }, [signedOut])

  return (
    <div className="chat-app-shell h-dvh bg-background text-[0.9375rem] leading-[1.4] text-foreground">
      {signedIn && (
        <Suspense fallback={null}>
          <Workspace
            key={workspaceKey}
            ownerId={account?.uid}
            library={library}
            drawer={drawer}
            draft={draft}
            onDraftChange={setDraft}
            notify={notify}
            deletedRef={deletedRef}
            restoreSignal={restoreSignal}
            getToken={getToken}
            onComposerFocus={warmOnFocus}
            onAnswerSettled={refreshBilling}
            onSignIn={auth ? signOut : undefined}
            onOpenBilling={onNavigate ? () => onNavigate('/billing') : undefined}
            userName={account && !account.anonymous ? account.name : null}
            account={
              <AccountControls
                account={account}
                billing={billing}
                billingEnabled={billingEnabled}
                compact={drawer}
                onNavigate={onNavigate}
                onSignIn={undefined}
                onSignOut={signOut}
                onResendVerification={resendVerification}
                onDeleteAccount={deleteAccount}
              />
            }
          />
        </Suspense>
      )}
      {signedOut && (
        <SignedOutHome
          drawer={drawer}
          draft={draft}
          onDraftChange={setDraft}
          onRequireAuth={() => setAuthOpen(true)}
          account={
            <AccountControls
              account={null}
              billingEnabled={billingEnabled}
              compact={drawer}
              onNavigate={onNavigate}
              onSignIn={() => setAuthOpen(true)}
              onSignOut={signOut}
              onResendVerification={resendVerification}
              onDeleteAccount={deleteAccount}
            />
          }
        />
      )}
      {configError && (
        <Suspense fallback={null}>
          <Dialog
            title="Could not connect"
            description="HomoeoLM could not load account settings. Check your connection and try again."
          >
            <Button
              type="button"
              className="h-11 w-full rounded-[10px] font-medium"
              onClick={() => setConfigAttempt((attempt) => attempt + 1)}
              data-autofocus
            >
              Try again
            </Button>
          </Dialog>
        </Suspense>
      )}
      {signedOut && authOpen && auth && (
        <Suspense fallback={null}>
          <AuthDialog auth={auth} onClose={() => setAuthOpen(false)} notice={notice?.text} />
        </Suspense>
      )}
      {mustVerify && auth && account && (
        <Suspense fallback={null}>
          <VerifyEmailDialog
            email={account.email}
            auth={auth}
            onSignOut={signOut}
            onDeleteAccount={deleteAccount}
          />
        </Suspense>
      )}
      {(signedIn || (signedOut && !authOpen)) && notice && (
        <div
          role="alert"
          style={{ bottom: 'calc(var(--composer-height, 0px) + 0.75rem)' }}
          className="animate-toast-rise fixed left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-[10px] border border-moss-border-strong bg-popover py-2 pr-2 pl-4 text-[0.8125rem] text-popover-foreground shadow-2xl"
        >
          <p>{notice.text}</p>
          {notice.restorable && (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto px-2 py-1 text-[0.8125rem] font-semibold text-primary"
              onClick={handleUndoDelete}
            >
              Undo
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={dismissNotice}
            aria-label="Dismiss"
            className="text-muted-foreground hover:bg-moss-hover hover:text-foreground"
          >
            <XIcon className="size-4" />
          </Button>
        </div>
      )}
    </div>
  )
}

function SignedOutHome({
  drawer,
  draft,
  onDraftChange,
  onRequireAuth,
  account,
}: {
  drawer: boolean
  draft: string
  onDraftChange: (value: string) => void
  onRequireAuth: () => void
  account: ReactNode
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarShown = drawer && sidebarOpen
  const composer = useRef<ComposerHandle>(null)
  const openDrawerButton = useRef<HTMLButtonElement>(null)
  const drawerContainer = useRef<HTMLDivElement>(null)
  const wasSidebarShown = useRef(false)
  const skipDrawerRestore = useRef(false)

  useEffect(() => {
    let raf1 = 0
    let raf2 = 0
    if (sidebarShown && !wasSidebarShown.current) {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          const btn = drawerContainer.current?.querySelector<HTMLButtonElement>('button[aria-label="Close chats"]')
          if (!btn) return
          void btn.offsetHeight
          btn.focus()
        })
      })
    } else if (!sidebarShown && wasSidebarShown.current) {
      if (skipDrawerRestore.current) {
        skipDrawerRestore.current = false
      } else if (drawer) {
        openDrawerButton.current?.focus()
      }
    }
    wasSidebarShown.current = sidebarShown
    return () => {
      if (raf1) cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [sidebarShown, drawer])

  useEffect(() => {
    if (!sidebarShown) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[role="dialog"]')) return
      setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sidebarShown])

  return (
    <SidebarProvider
      style={SIDEBAR_STYLE}
      enableShortcut={false}
      persistCookie={false}
      className="h-dvh min-h-0 overflow-hidden bg-background"
      data-sidebar={sidebarShown ? 'open' : undefined}
    >
      <div ref={drawerContainer} className="contents">
        <SidebarSlot drawer={drawer} open={sidebarOpen}>
          <Sidebar
            chats={[]}
            activeId=""
            drawer={drawer}
            onNew={() => {
              skipDrawerRestore.current = true
              setSidebarOpen(false)
              composer.current?.focus()
            }}
            onOpen={() => {}}
            onDelete={() => {}}
            onClose={() => setSidebarOpen(false)}
            footer={account}
          />
        </SidebarSlot>
      </div>

      {sidebarShown && (
        <div
          className="animate-fade-in-item fixed inset-0 z-20 bg-black/75"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <SidebarInset
        data-empty=""
        inert={sidebarShown}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        <MossPixels />
        <header className="relative z-1 flex min-h-14 items-center justify-between gap-3 bg-gradient-to-b from-black/78 via-black/42 to-transparent px-4 py-2">
          {drawer && (
            <Button
              ref={openDrawerButton}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open chats"
              className="text-muted-foreground hover:bg-moss-hover hover:text-foreground"
            >
              <MenuIcon className="size-5" />
            </Button>
          )}
          <Button
            type="button"
            onClick={onRequireAuth}
            className="ml-auto rounded-full bg-primary px-4 text-[0.8125rem] font-semibold text-primary-foreground hover:bg-moss-primary-hover active:scale-95"
          >
            Sign in
          </Button>
        </header>

        <div className="scroller scroller-empty relative z-1 flex flex-1 flex-col items-center overflow-x-hidden overflow-y-auto">
          <div className="empty-hero relative z-1 mx-auto my-auto flex w-full max-w-[47rem] flex-col items-center justify-center gap-4 px-4 pt-6 pb-8 sm:gap-6 sm:px-6 sm:pt-8 sm:pb-12">
            <Welcome />
            <div className="empty-composer relative z-2 w-full">
              <Composer
                ref={composer}
                draft={draft}
                onDraftChange={onDraftChange}
                compact={drawer}
                busy={false}
                floating
                onAsk={() => {
                  onRequireAuth()
                  return false
                }}
                onStop={() => {}}
              />
            </div>
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false)
  useEffect(() => {
    const list = window.matchMedia?.(query)
    if (!list) return
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}
