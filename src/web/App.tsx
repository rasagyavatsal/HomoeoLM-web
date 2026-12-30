import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { MenuIcon, SquarePenIcon, XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { RoutePath } from '@/lib/router'
import { cn } from '@/lib/utils'
import {
  type AnswerRatings,
  type BillingStatus,
  type ChatSummary,
  type ClientConfig,
  MAX_SAVED_MESSAGES,
} from './contracts.ts'
import { AccountControls } from './AccountControls.tsx'
import { errorMessage, getJson, warmup } from './api.ts'
import { type Account, type AuthClient, authErrorMessage, connectAuth } from './auth.ts'
import { AuthDialog, VerifyEmailDialog } from './AuthDialog.tsx'
import { Composer, type ComposerHandle } from './Composer.tsx'
import { type Conversation, newConversation, savedMessages } from './conversation.ts'
import { Dialog } from './Dialog.tsx'
import {
  AccountLibrary,
  type ChatLibrary,
  LocalLibrary,
  isRatingClient,
  moveIntoAccount,
  openChat,
  pendingAnswer,
} from './library.ts'
import { MossPixels } from './MossPixels.tsx'
import { PractitionerNotice } from './PractitionerNotice.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Thread } from './Thread.tsx'
import { useChat } from './useChat.ts'
import { feedbackFor, feedbackId, useFeedback } from './useFeedback.ts'
import { Welcome } from './Welcome.tsx'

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

interface DeletedChat {
  chat: Conversation
  library: ChatLibrary
  open: boolean
  ratings?: Record<number, AnswerRatings> | undefined
}

interface ChatAppProps {
  onNavigate?: (to: RoutePath) => void
}

const SIDEBAR_STYLE = { '--sidebar-width': '17.5rem' } as CSSProperties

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
    <TooltipProvider delayDuration={300}>
      <div className="chat-app-shell h-dvh bg-background text-[0.9375rem] leading-[1.4] text-foreground">
      {signedIn && (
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
      )}
      {signedOut && authOpen && auth && (
        <AuthDialog auth={auth} onClose={() => setAuthOpen(false)} notice={notice?.text} />
      )}
      {mustVerify && auth && account && (
        <VerifyEmailDialog
          email={account.email}
          auth={auth}
          onSignOut={signOut}
          onDeleteAccount={deleteAccount}
        />
      )}
      {signedIn && <PractitionerNotice />}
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
    </TooltipProvider>
  )
}

function SidebarSlot({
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

interface WorkspaceProps {
  ownerId?: string
  /** Where chats are saved; null while that is being worked out. */
  library: ChatLibrary | null
  drawer: boolean
  draft: string
  onDraftChange: (value: string) => void
  notify: (message: string, restorable?: boolean) => void
  deletedRef: { current: DeletedChat | null }
  restoreSignal: number
  getToken: () => Promise<string | null>
  onComposerFocus?: (() => void) | undefined
  onAnswerSettled: () => void
  onSignIn?: (() => void) | undefined
  onOpenBilling?: (() => void) | undefined
  /** Display name for the personalized empty-chat greeting, if signed in with a name. */
  userName?: string | null
  /** The guest or account profile for the sidebar. */
  account?: ReactNode
}

/** Only a continuation of the saved conversation may replace it on a retry. */
function extendsSavedChat(pending: Conversation, saved: Conversation | null): boolean {
  if (!saved) return true
  if (saved.updatedAt > pending.updatedAt || saved.messages.length >= pending.messages.length) return false
  return saved.messages.every((message, i) => {
    const prior = pending.messages[i]
    return prior?.id === message.id && prior.role === message.role && prior.content === message.content
  })
}

/** The chats in one library and the open conversation. */
function Workspace({
  ownerId,
  library,
  drawer,
  draft,
  onDraftChange: setDraft,
  notify: setNotice,
  deletedRef,
  restoreSignal,
  getToken,
  onComposerFocus,
  onAnswerSettled,
  onSignIn,
  onOpenBilling,
  userName,
  account,
}: WorkspaceProps) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null)
  const [reopen] = useState(() => {
    const id = openChat.get()
    return id ? { id } : null
  })
  const [reopening, setReopening] = useState(() => Boolean(reopen))
  // Only the most recent selection may replace the conversation, even on reload.
  const opening = useRef(reopen)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const composer = useRef<ComposerHandle>(null)
  const openDrawerButton = useRef<HTMLButtonElement>(null)
  const drawerContainer = useRef<HTMLDivElement>(null)
  const wasSidebarShown = useRef(false)
  const skipDrawerRestore = useRef(false)
  const deleting = useRef(new Set<string>())
  const removedWhileLoading = useRef<Set<string> | null>(null)

  // Chats answered before there is a library to save to, saved once there is one.
  const unsaved = useRef(new Map<string, { conversation: Conversation; acknowledge?: () => void }>())
  const save = useCallback(
    (conversation: Conversation) => {
      if (!conversation.messages.length) return
      const acknowledge = ownerId
        ? pendingAnswer.save({ ...conversation, messages: savedMessages(conversation.messages) }, ownerId)
        : undefined
      if (!library) {
        unsaved.current.set(conversation.id, { conversation, acknowledge })
        return
      }
      setChats((list) => [
        { id: conversation.id, title: conversation.title, updatedAt: conversation.updatedAt },
        ...(list ?? []).filter((chat) => chat.id !== conversation.id),
      ])
      library
        .save(conversation)
        .then(acknowledge)
        .catch((error: unknown) => setNotice(`This chat could not be saved. ${errorMessage(error)}`))
    },
    [library, ownerId, setNotice],
  )
  const chat = useChat({
    ownerId,
    onSettled: save,
    getToken,
    onAnswerSettled,
  })
  const { conversation } = chat
  // Ratings are saved through the API for anonymous and verified accounts alike.
  const ratingClient = isRatingClient(library) ? library : null
  const feedback = useFeedback(conversation, ratingClient, setNotice)
  const scroller = useFollow(conversation)
  const isEmpty = conversation.messages.length === 0
  const composerArea = useComposerHeight(isEmpty)
  // The open chat, for callbacks that finish after it may have changed.
  const current = useRef(conversation)
  const chatsRef = useRef(chats)
  useEffect(() => {
    current.current = conversation
    chatsRef.current = chats
  })

  // Load the chat list, reopen the chat last open, and recover any interrupted question.
  useEffect(() => {
    setChats(null)
    if (!library) return
    let active = true
    const removed = new Set<string>()
    removedWhileLoading.current = removed
    const saving = [...unsaved.current.values()].map(({ conversation, acknowledge }) =>
      library
        .save(conversation)
        .then(acknowledge)
        .catch((error: unknown) => setNotice(`This chat could not be saved. ${errorMessage(error)}`)),
    )
    unsaved.current.clear()
    // Listed once those are saved, so the list includes them.
    Promise.all(saving)
      .then(() => library.list())
      .then(
        (list) => {
          if (!active) return
          removedWhileLoading.current = null
          // New answers and deletions can finish while this snapshot is in flight.
          setChats((current) => {
            const edited = new Set(current?.map((chat) => chat.id))
            const rest = list.filter(({ id }) => !edited.has(id) && !removed.has(id))
            return [...(current ?? []), ...rest].sort((a, b) => b.updatedAt - a.updatedAt)
          })
        },
        (error: unknown) => {
          if (!active) return
          removedWhileLoading.current = null
          setChats((current) => current ?? [])
          setNotice(`Your chats could not be loaded. ${errorMessage(error)}`)
        },
      )
    if (reopen && opening.current === reopen) {
      const pending = pendingAnswer.get(ownerId)
      library
        .open(reopen.id)
        .then(
          (saved) => {
            if (!active || opening.current !== reopen || current.current.messages.length) return
            if (pending?.id === reopen.id && extendsSavedChat(pending, saved)) {
              const last = pending.messages.at(-1)
              chat.open(pending)
              if (ownerId && last?.role === 'assistant' && last.status !== 'error') save(pending)
              return
            }
            if (pending && saved && pending.id === saved.id) pendingAnswer.clear(saved.id)
            if (saved) chat.open(saved)
          },
          () => {
            if (!active || opening.current !== reopen || current.current.messages.length) return
            if (pending && pending.id === reopen.id) chat.open(pending)
          },
        )
        .finally(() => {
          if (active && opening.current === reopen) setReopening(false)
        })
    }
    return () => {
      active = false
    }
  }, [library, reopen, chat.open, setNotice, ownerId, save])

  // Restore a recently deleted chat when the toast's Undo button is clicked.
  const lastRestore = useRef(restoreSignal)
  useEffect(() => {
    if (restoreSignal === lastRestore.current) return
    lastRestore.current = restoreSignal
    const deleted = deletedRef.current
    deletedRef.current = null
    if (!deleted || deleted.library !== library) return
    const selection = deleted.open && !current.current.messages.length ? { id: deleted.chat.id } : null
    if (selection) opening.current = selection
    void deleted.library.save(deleted.chat).then(
      async () => {
        if (deleted.ratings && isRatingClient(deleted.library)) {
          const ratingLib = deleted.library
          await Promise.allSettled(
            Object.entries(deleted.ratings).map(([messageId, answerRatings]) => {
              const fb = feedbackFor(deleted.chat.messages, Number(messageId), answerRatings)
              return fb ? ratingLib.rate(feedbackId(deleted.chat.id, Number(messageId)), fb) : Promise.resolve()
            }),
          )
        }
        const summary: ChatSummary = {
          id: deleted.chat.id,
          title: deleted.chat.title,
          updatedAt: deleted.chat.updatedAt,
        }
        setChats((list) =>
          list
            ? [...list.filter((item) => item.id !== summary.id), summary].sort((a, b) => b.updatedAt - a.updatedAt)
            : list,
        )
        if (selection && opening.current === selection && !current.current.messages.length) chat.open(deleted.chat)
      },
      (error: unknown) => setNotice(`That chat could not be restored. ${errorMessage(error)}`),
    )
  }, [restoreSignal, library, deletedRef, chat.open, setNotice])

  // An empty chat leaves the remembered one alone: it may be a workspace that has not loaded yet.
  useEffect(() => {
    if (conversation.messages.length) openChat.set(conversation.id)
  }, [conversation.id, conversation.messages.length])

  const focusComposer = () => composer.current?.focus()

  const hasRoom = () => {
    // Failed attempts aren't persisted. Reserve space for both sides of the next exchange.
    const { messages } = conversation
    if (messages.length + 2 <= MAX_SAVED_MESSAGES || savedMessages(messages).length + 2 <= MAX_SAVED_MESSAGES) {
      return true
    }
    setNotice('This chat is full. Start a new chat to send your question.')
    return false
  }

  const ask = (question: string) => {
    if (!hasRoom()) return false
    opening.current = null
    chat.ask(question)
  }

  const startNew = () => {
    opening.current = null
    setReopening(false)
    openChat.set(null)
    pendingAnswer.clear(current.current.id)
    chat.open(newConversation())
    skipDrawerRestore.current = true
    setSidebarOpen(false)
    focusComposer()
  }

  const openSaved = async (id: string) => {
    skipDrawerRestore.current = true
    setSidebarOpen(false)
    setReopening(false)
    const selection = { id }
    opening.current = selection
    if (!library || id === conversation.id || deleting.current.has(id)) return
    try {
      const saved = await library.open(id)
      if (opening.current !== selection) return
      if (!saved) {
        setChats((list) => list?.filter((item) => item.id !== id) ?? null)
        setNotice('That chat no longer exists.')
        return
      }
      chat.open(saved)
    } catch (error) {
      if (opening.current !== selection) return
      setNotice(`That chat could not be opened. ${errorMessage(error)}`)
    }
  }

  const remove = async (id: string) => {
    if (!library || deleting.current.has(id)) return
    deleting.current.add(id)
    if (opening.current?.id === id) opening.current = null
    // Switching away stops a stream and saves its partial answer. Do that before
    // reading the Undo snapshot, so the save cannot recreate a deleted chat.
    const wasOpen = id === current.current.id
    if (wasOpen) startNew()
    const previousUpdatedAt = chatsRef.current?.find((item) => item.id === id)?.updatedAt ?? 0
    try {
      const opened = await library.open(id)
      const snapshot =
        opened && opened.updatedAt === 0 && previousUpdatedAt > 0
          ? { ...opened, updatedAt: previousUpdatedAt }
          : opened
      const ratings = snapshot && isRatingClient(library) ? await library.ratings(id).catch(() => undefined) : undefined
      await library.remove(id)
      removedWhileLoading.current?.add(id)
      deletedRef.current = snapshot ? { chat: snapshot, library, open: wasOpen, ratings } : null
      setChats((list) => list?.filter((item) => item.id !== id) ?? null)
      if (snapshot) setNotice('Chat deleted', true)
      pendingAnswer.clear(id)
    } catch (error) {
      setNotice(`That chat could not be deleted. ${errorMessage(error)}`)
    } finally {
      deleting.current.delete(id)
    }
  }

  const sidebarShown = sidebarOpen && drawer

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

  const showEmptyStage = isEmpty && !reopening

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
            chats={chats}
            activeId={conversation.id}
            drawer={drawer}
            onNew={startNew}
            onOpen={openSaved}
            onDelete={remove}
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
        data-empty={showEmptyStage || undefined}
        inert={sidebarShown}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        {showEmptyStage && <MossPixels />}
        {drawer && (
          <header
            className={cn(
              'relative z-1 flex min-h-14 items-center justify-between gap-3 px-4 py-2',
              showEmptyStage
                ? 'bg-gradient-to-b from-black/78 via-black/42 to-transparent'
                : 'border-b border-border',
            )}
          >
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
            {!isEmpty && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={startNew}
                aria-label="New chat"
                title="New chat"
                className="bg-moss-primary-soft text-primary hover:bg-moss-primary-soft-hover hover:text-primary"
              >
                <SquarePenIcon className="size-4" />
              </Button>
            )}
          </header>
        )}

        {reopening && isEmpty ? null : isEmpty ? (
          <div
            className="scroller scroller-empty relative z-1 flex flex-1 flex-col items-center overflow-x-hidden overflow-y-auto"
            ref={scroller}
          >
            <div className="empty-hero relative z-1 mx-auto my-auto flex w-full max-w-[47rem] flex-col items-center justify-center gap-4 px-4 pt-6 pb-8 sm:gap-6 sm:px-6 sm:pt-8 sm:pb-12">
              <Welcome key={conversation.id} name={userName} />
              <div ref={composerArea} className="empty-composer relative z-2 w-full">
                <Composer
                  ref={composer}
                  draft={draft}
                  onDraftChange={setDraft}
                  compact={drawer}
                  busy={chat.busy}
                  floating
                  onAsk={ask}
                  onStop={chat.stop}
                  onFocus={onComposerFocus}
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="scroller flex-1 overflow-y-auto min-[56rem]:[scrollbar-gutter:stable_both-edges]" ref={scroller}>
              <div className="mx-auto w-full max-w-[47rem] px-4 sm:px-6">
                <Thread
                  key={conversation.id}
                  messages={conversation.messages}
                  onRetry={() => {
                    if (!hasRoom()) return
                    opening.current = null
                    chat.retry()
                  }}
                  ratings={feedback.ratings}
                  onRate={ratingClient ? feedback.rate : undefined}
                  onNote={ratingClient ? feedback.note : undefined}
                  onSignIn={onSignIn}
                  onOpenBilling={onOpenBilling}
                />
              </div>
            </div>

            <footer
              ref={composerArea}
              className="bg-gradient-to-b from-transparent via-background to-background pt-1 pb-3"
            >
              <div className="mx-auto w-full max-w-[47rem] px-4 sm:px-6">
                <Composer
                  ref={composer}
                  draft={draft}
                  onDraftChange={setDraft}
                  compact={drawer}
                  busy={chat.busy}
                  onAsk={ask}
                  onStop={chat.stop}
                  onFocus={onComposerFocus}
                />
              </div>
            </footer>
          </>
        )}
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

/**
 * Keep a scroll container at its end as messages stream in, unless the reader has scrolled up.
 * A new question, or another chat, always scrolls to the end.
 */
function useFollow({ id, messages }: Conversation) {
  const ref = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const last = messages.at(-1)
  const empty = !messages.length
  const questions = messages.filter((message) => message.role === 'user').length

  // Leaving the welcome screen replaces its scroll container with the thread's.
  useEffect(() => {
    const element = ref.current
    if (empty || !element) return
    const onScroll = () => {
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => element.removeEventListener('scroll', onScroll)
  }, [empty])

  useLayoutEffect(() => {
    pinned.current = true
  }, [id, questions])

  useLayoutEffect(() => {
    const element = ref.current
    if (element && pinned.current) element.scrollTop = element.scrollHeight
  }, [id, messages.length, last?.content, last?.status, last?.progress])

  return ref
}

/** Keep `--composer-height` in step with the docked composer, so toasts sit clear of it. */
function useComposerHeight(isEmpty: boolean) {
  const ref = useRef<HTMLDivElement & HTMLElement>(null)
  useLayoutEffect(() => {
    if (isEmpty) {
      document.documentElement.style.setProperty('--composer-height', '0px')
      return
    }
    const element = ref.current
    if (!element) return
    const update = () => document.documentElement.style.setProperty('--composer-height', `${element.offsetHeight}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      observer.disconnect()
      document.documentElement.style.setProperty('--composer-height', '0px')
    }
  }, [isEmpty])
  return ref
}
