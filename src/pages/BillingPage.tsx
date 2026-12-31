import type { Auth, AuthError, User } from 'firebase/auth'
import { type FormEvent, type MouseEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowLeftIcon } from 'lucide-react'

import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { CONTACT_EMAIL } from '@/data/content'
import {
  ApiError,
  type BillingStatus,
  createCheckoutSession,
  createPortalSession,
  fetchBillingStatus,
  fetchClientConfig,
  freshIdToken,
  initFirebaseAuth,
} from '@/lib/billing'
import type { RoutePath } from '@/lib/router'
import { authErrorMessage, clearPendingMergeToken, rememberPendingMergeToken } from '@/web/auth.ts'
import { onIdTokenChanged, signOut } from '@/web/firebase-auth-core.ts'
import { GoogleMark } from '@/web/icons.tsx'

let billingActionsPromise: Promise<typeof import('@/web/firebase-auth-actions.ts')> | null = null
function loadBillingAuthActions() {
  billingActionsPromise ??= import('@/web/firebase-auth-actions.ts')
  return billingActionsPromise
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function BillingPage({ onNavigate }: { onNavigate?: (to: RoutePath) => void } = {}) {
  const emailId = useId()
  const passwordId = useId()
  const [loadingConfig, setLoadingConfig] = useState(true)
  const [billingEnabled, setBillingEnabled] = useState(false)
  const [auth, setAuth] = useState<Auth | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<BillingStatus | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [busyAction, setBusyAction] = useState<'checkout' | 'portal' | 'auth' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [returnedFromCheckout] = useState(() => new URLSearchParams(window.location.search).get('checkout') === 'return')
  const googlePreparedRef = useRef(false)

  const prepareGoogleSignIn = useCallback(() => {
    if (!auth || googlePreparedRef.current) return
    googlePreparedRef.current = true
    void loadBillingAuthActions()
      .then((actions) => actions.getRedirectResult(auth, actions.browserPopupRedirectResolver))
      .catch(() => {})
  }, [auth])

  useEffect(() => {
    let active = true
    fetchClientConfig()
      .then((config) => {
        if (!active) return
        setBillingEnabled(config.billingEnabled)
        if (config.auth) setAuth(initFirebaseAuth(config.auth))
      })
      .catch((err: unknown) => {
        if (!active) return
        setError(err instanceof Error ? err.message : 'Unable to load billing right now.')
      })
      .finally(() => {
        if (active) setLoadingConfig(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!auth) return
    return onIdTokenChanged(auth, (next) => {
      setUser(next && !next.isAnonymous ? next : null)
    })
  }, [auth])

  const loadStatus = useCallback(
    async (signedInUser: User): Promise<{ ok: true; status: BillingStatus } | { ok: false; retryable: boolean }> => {
      setLoadingStatus(true)
      setError(null)
      try {
        const token = await freshIdToken(signedInUser)
        const next = await fetchBillingStatus(token)
        setStatus(next)
        return { ok: true, status: next }
      } catch (err: unknown) {
        setError(err instanceof ApiError ? err.message : 'Unable to load your subscription status.')
        const retryable = !(err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status >= 500))
        return { ok: false, retryable }
      } finally {
        setLoadingStatus(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (!user || !user.emailVerified) {
      setStatus(null)
      return
    }
    let cancelled = false
    let timer: number | undefined
    const run = async (attemptsLeft: number) => {
      const result = await loadStatus(user)
      if (cancelled || !returnedFromCheckout) return
      if (!result.ok) {
        setNotice(null)
        return
      }
      if (result.status.plan === 'pro') {
        setNotice('Your Pro subscription is active.')
        return
      }
      if (attemptsLeft <= 0) {
        setNotice(
          `Payment confirmation is taking longer than expected. Refresh in a minute, or contact ${CONTACT_EMAIL} if you were charged.`,
        )
        return
      }
      setNotice('Confirming your payment with Dodo Payments. Your plan updates automatically in a moment.')
      timer = window.setTimeout(() => {
        void run(attemptsLeft - 1)
      }, 3000)
    }
    void run(returnedFromCheckout ? 5 : 0)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
    }
  }, [user, loadStatus, returnedFromCheckout])

  const handleGoogleSignIn = async () => {
    if (!auth) return
    setBusyAction('auth')
    setError(null)
    setNotice(null)
    try {
      const actions = await loadBillingAuthActions()
      const provider = new actions.GoogleAuthProvider()
      const resolver = actions.browserPopupRedirectResolver
      const anonymous = auth.currentUser?.isAnonymous ? auth.currentUser : null
      if (!anonymous) {
        await actions.signInWithPopup(auth, provider, resolver)
        return
      }
      try {
        await actions.linkWithPopup(anonymous, provider, resolver)
      } catch (linkError) {
        const code = typeof linkError === 'object' && linkError !== null && 'code' in linkError ? String(linkError.code) : ''
        if (code !== 'auth/credential-already-in-use' && code !== 'auth/email-already-in-use') throw linkError
        const anonToken = await anonymous.getIdToken(false).catch(() => null)
        if (anonToken) rememberPendingMergeToken(anonToken)
        try {
          const existingCredential = actions.GoogleAuthProvider.credentialFromError(linkError as AuthError)
          if (existingCredential) await actions.signInWithCredential(auth, existingCredential)
          else await actions.signInWithPopup(auth, provider, resolver)
        } catch (signInError) {
          if (anonToken) clearPendingMergeToken(anonToken)
          throw signInError
        }
      }
    } catch (err: unknown) {
      const message = authErrorMessage(err)
      if (message) setError(message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleEmailSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!auth) return
    setBusyAction('auth')
    setError(null)
    setNotice(null)
    try {
      const actions = await loadBillingAuthActions()
      if (mode === 'reset') {
        await actions.sendPasswordResetEmail(auth, email.trim())
        setNotice('Password reset link sent. Check your inbox.')
      } else if (mode === 'signup') {
        const anonymous = auth.currentUser?.isAnonymous ? auth.currentUser : null
        const cred = anonymous
          ? await actions.linkWithCredential(anonymous, actions.EmailAuthProvider.credential(email.trim(), password))
          : await actions.createUserWithEmailAndPassword(auth, email.trim(), password)
        await actions.sendEmailVerification(cred.user).catch(() => {})
        setNotice('Account created. Verify your email address from the link we sent, then refresh this page.')
      } else {
        const anonToken = auth.currentUser?.isAnonymous
          ? await auth.currentUser.getIdToken(false).catch(() => null)
          : null
        if (anonToken) rememberPendingMergeToken(anonToken)
        try {
          await actions.signInWithEmailAndPassword(auth, email.trim(), password)
        } catch (signInError) {
          if (anonToken) clearPendingMergeToken(anonToken)
          throw signInError
        }
      }
    } catch (err: unknown) {
      const message = authErrorMessage(err)
      if (message) setError(message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleResendVerification = async () => {
    if (!user) return
    setBusyAction('auth')
    setError(null)
    try {
      const actions = await loadBillingAuthActions()
      await actions.sendEmailVerification(user)
      setNotice(`Verification link sent to ${user.email}.`)
    } catch (err: unknown) {
      setError(authErrorMessage(err) || 'Could not send verification email.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleRefreshVerification = async () => {
    if (!user) return
    setBusyAction('auth')
    setError(null)
    try {
      await user.reload()
      if (user.emailVerified) {
        await user.getIdToken(true)
        await loadStatus(user)
      } else {
        setNotice('Your email address is not verified yet. Open the link in your inbox and try again.')
      }
    } catch (err: unknown) {
      setError(authErrorMessage(err) || 'Could not refresh account status.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleSignOut = () => {
    if (!auth) return
    rememberPendingMergeToken(null)
    void signOut(auth)
  }

  const handleUpgrade = async () => {
    if (!user) return
    setBusyAction('checkout')
    setError(null)
    try {
      const token = await freshIdToken(user)
      const url = await createCheckoutSession(token)
      window.location.assign(url)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout.')
      setBusyAction(null)
    }
  }

  const handleManage = async () => {
    if (!user) return
    setBusyAction('portal')
    setError(null)
    try {
      const token = await freshIdToken(user)
      const url = await createPortalSession(token)
      window.location.assign(url)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to open billing portal.')
      setBusyAction(null)
    }
  }

  const priceLabel = status?.priceLabel || '₹999 / month'
  const isPro = status?.plan === 'pro'

  const handleBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    onNavigate('/')
  }

  const switchMode = (next: 'signin' | 'signup' | 'reset') => {
    setMode(next)
    setPassword('')
    setError(null)
    setNotice(null)
  }

  const primaryButtonClass =
    'min-h-11 rounded-[10px] bg-primary px-5 text-[14.5px] font-semibold text-primary-foreground hover:bg-moss-primary-hover forced-colors:border forced-colors:border-[ButtonText]'
  const secondaryButtonClass =
    'min-h-11 rounded-[10px] border-moss-border-strong bg-card px-5 text-[14.5px] font-medium text-foreground hover:bg-moss-sunken dark:border-moss-border-strong dark:bg-card dark:hover:bg-moss-sunken forced-colors:border forced-colors:border-[ButtonText]'

  return (
    <main className="flex-1 px-5 pt-10 pb-20 md:px-8">
      <div className="mx-auto max-w-4xl space-y-8">
        <header className="space-y-3">
          <a
            href="/"
            onClick={handleBack}
            className="inline-flex items-center gap-1.5 rounded-sm text-[14px] font-medium text-primary no-underline underline-offset-3 hover:underline outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Back to chat
          </a>
          <h1 className="font-brand text-[clamp(2.1rem,4vw,3rem)] leading-[1.08] font-semibold tracking-[-0.025em] text-foreground">
            Plans &amp; billing
          </h1>
          <p className="max-w-[40rem] text-[16px] leading-[1.6] text-muted-foreground">
            {user
              ? 'Manage your HomoeoLM plan and monthly allowance. Payments are processed by Dodo Payments as Merchant of Record.'
              : 'Sign in to manage your HomoeoLM plan and monthly allowance. Payments are processed by Dodo Payments as Merchant of Record.'}
          </p>
        </header>

        {error && (
          <Alert
            variant="destructive"
            className="rounded-xl border-moss-danger-border bg-moss-danger-soft px-4 py-3 text-[14.5px] text-destructive"
          >
            {error}
          </Alert>
        )}

        {notice && (
          <Alert
            role="status"
            className="rounded-xl border-moss-primary-border bg-moss-primary-soft px-4 py-3 text-[14.5px] text-primary"
          >
            {notice}
          </Alert>
        )}

        <section aria-label="Plans" className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Card className="rounded-2xl border border-border bg-popover py-6 shadow-none ring-0 md:py-7">
            <CardHeader className="px-6 md:px-7">
              <CardTitle className="font-brand text-xl font-semibold text-foreground">Free</CardTitle>
              <CardAction className="row-span-1">
                <Badge
                  variant="secondary"
                  className="h-auto rounded-full bg-card px-2.5 py-0.5 text-[14px] font-semibold text-muted-foreground"
                >
                  ₹0
                </Badge>
              </CardAction>
              <CardDescription className="col-span-full pt-1 text-[14.5px] leading-[1.55] text-muted-foreground">
                Try HomoeoLM on reference questions each month.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 md:px-7">
              <ul className="list-disc space-y-2 pl-5 text-[14.5px] text-muted-foreground marker:text-moss-subtle">
                <li>15 questions per month</li>
                <li>Full multi-book analysis across all five classical texts</li>
                <li>Synced chat history across devices</li>
              </ul>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border border-moss-primary-border bg-moss-primary-soft/50 py-6 shadow-none ring-0 md:py-7">
            <CardHeader className="px-6 md:px-7">
              <CardTitle className="font-brand text-xl font-semibold text-foreground">Pro</CardTitle>
              <CardAction className="row-span-1">
                <Badge
                  variant="outline"
                  className="h-auto rounded-full border-moss-gold-border bg-moss-gold-soft px-2.5 py-0.5 text-[14px] font-semibold text-moss-gold"
                >
                  {priceLabel}
                </Badge>
              </CardAction>
              <CardDescription className="col-span-full pt-1 text-[14.5px] leading-[1.55] text-muted-foreground">
                Built for everyday reference across all five classical homoeopathic texts.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 md:px-7">
              <ul className="list-disc space-y-2 pl-5 text-[14.5px] text-muted-foreground marker:text-primary">
                <li>Unlimited questions (fair-use)</li>
                <li>Full multi-book analysis across all five classical texts</li>
                <li>Cancel anytime; access continues through the paid period</li>
              </ul>
            </CardContent>
          </Card>
        </section>

        <section aria-label="Your account">
          <Card className="rounded-2xl border border-border bg-popover py-6 shadow-none ring-0 md:py-7">
            <CardContent className="px-6 md:px-7">
              {loadingConfig ? (
                <div role="status" className="min-h-[25rem] max-w-md space-y-5">
                  <span className="sr-only">Loading account settings…</span>
                  <div className="space-y-2">
                    <Skeleton className="h-7 w-52" />
                    <Skeleton className="h-4 w-72" />
                  </div>
                  <Skeleton className="h-11 w-full rounded-[10px]" />
                  <Skeleton className="h-4 w-full" />
                  <div className="space-y-3.5">
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-14" />
                      <Skeleton className="h-11 w-full rounded-[10px]" />
                    </div>
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-11 w-full rounded-[10px]" />
                    </div>
                    <Skeleton className="h-11 w-full rounded-[10px]" />
                  </div>
                </div>
              ) : !auth ? (
                <p className="text-[15px] text-muted-foreground">
                  Billing sign-in is not configured yet. Contact{' '}
                  <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-3">
                    {CONTACT_EMAIL}
                  </a>{' '}
                  for help.
                </p>
              ) : !user ? (
                <div className="max-w-md space-y-5">
                  <div>
                    <h2 className="font-brand text-xl font-semibold text-foreground">
                      {mode === 'signup'
                        ? 'Create your account'
                        : mode === 'reset'
                          ? 'Reset password'
                          : 'Sign in to manage billing'}
                    </h2>
                    <p className="mt-1 text-[14px] text-muted-foreground">
                      {mode === 'reset'
                        ? "Enter your email address and we'll send you a reset link."
                        : 'Sign in with your Google or email account.'}
                    </p>
                  </div>

                  {mode !== 'reset' && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busyAction !== null}
                        onPointerEnter={prepareGoogleSignIn}
                        onFocus={prepareGoogleSignIn}
                        onClick={handleGoogleSignIn}
                        className={`${secondaryButtonClass} w-full`}
                      >
                        <GoogleMark /> Continue with Google
                      </Button>

                      <FieldSeparator className="my-0 text-xs *:data-[slot=field-separator-content]:bg-popover *:data-[slot=field-separator-content]:text-moss-subtle">
                        or with email
                      </FieldSeparator>
                    </>
                  )}

                  <form onSubmit={handleEmailSubmit}>
                    <FieldGroup className="gap-3.5">
                      <Field className="gap-1.5">
                        <FieldLabel htmlFor={emailId} className="text-[13.5px] font-medium text-foreground">
                          Email
                        </FieldLabel>
                        <Input
                          id={emailId}
                          type="email"
                          required
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder="you@example.com"
                          autoComplete="email"
                          className="h-11 rounded-[10px] border-moss-border-strong bg-card px-3.5 text-[15px] text-foreground placeholder:text-moss-subtle dark:bg-card"
                        />
                      </Field>

                      {mode !== 'reset' && (
                        <Field className="gap-1.5">
                          <FieldLabel htmlFor={passwordId} className="text-[13.5px] font-medium text-foreground">
                            Password
                          </FieldLabel>
                          <Input
                            id={passwordId}
                            type="password"
                            required
                            minLength={mode === 'signup' ? 6 : undefined}
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                            className="h-11 rounded-[10px] border-moss-border-strong bg-card px-3.5 text-[15px] text-foreground placeholder:text-moss-subtle dark:bg-card"
                          />
                        </Field>
                      )}

                      <Button type="submit" disabled={busyAction !== null} className={`${primaryButtonClass} w-full`}>
                        {mode === 'signup'
                          ? 'Create account'
                          : mode === 'reset'
                            ? 'Send reset link'
                            : 'Sign in'}
                      </Button>
                    </FieldGroup>
                  </form>

                  <div className="flex flex-wrap gap-4 text-[13.5px] text-primary">
                    {mode !== 'signin' && (
                      <Button
                        type="button"
                        variant="link"
                        onClick={() => switchMode('signin')}
                        className="h-auto p-0 text-[13.5px] text-primary underline underline-offset-3"
                      >
                        Sign in instead
                      </Button>
                    )}
                    {mode !== 'signup' && (
                      <Button
                        type="button"
                        variant="link"
                        onClick={() => switchMode('signup')}
                        className="h-auto p-0 text-[13.5px] text-primary underline underline-offset-3"
                      >
                        Create account
                      </Button>
                    )}
                    {mode !== 'reset' && (
                      <Button
                        type="button"
                        variant="link"
                        onClick={() => switchMode('reset')}
                        className="h-auto p-0 text-[13.5px] text-primary underline underline-offset-3"
                      >
                        Forgot password?
                      </Button>
                    )}
                  </div>
                </div>
              ) : !user.emailVerified ? (
                <div className="space-y-4">
                  <p className="text-[15px] text-foreground">
                    Signed in as <strong>{user.email}</strong>. Verify your email address to view your
                    plan or subscribe.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleRefreshVerification}
                      className={primaryButtonClass}
                    >
                      I verified my email
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={handleResendVerification}
                      className={secondaryButtonClass}
                    >
                      Resend verification email
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={handleSignOut}
                      className={secondaryButtonClass}
                    >
                      Sign out
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] text-moss-subtle">Signed in as</p>
                      <p className="text-[15.5px] font-semibold text-foreground">{user.email}</p>
                    </div>
                    <Button type="button" variant="outline" onClick={handleSignOut} className={secondaryButtonClass}>
                      Sign out
                    </Button>
                  </div>

                  {loadingStatus && !status ? (
                    <div role="status" className="grid grid-cols-1 gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
                      <span className="sr-only">Checking your plan…</span>
                      <div className="space-y-2">
                        <Skeleton className="h-3.5 w-20" />
                        <Skeleton className="h-5 w-24" />
                      </div>
                      <div className="space-y-2">
                        <Skeleton className="h-3.5 w-28" />
                        <Skeleton className="h-5 w-20" />
                      </div>
                    </div>
                  ) : !billingEnabled || (status && !status.enabled) ? (
                    <p className="text-[15px] text-muted-foreground">
                      Paid subscriptions are not open yet on this environment. Check back soon or write
                      to{' '}
                      <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-3">
                        {CONTACT_EMAIL}
                      </a>
                      .
                    </p>
                  ) : status ? (
                    <>
                      <div className="grid grid-cols-1 gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
                        <div>
                          <p className="text-[12.5px] text-moss-subtle">Current plan</p>
                          <div className="mt-0.5 flex items-center gap-2">
                            <p className="text-[16px] font-semibold text-foreground">{isPro ? 'Pro' : 'Free'}</p>
                            {isPro && (
                              <Badge
                                variant="outline"
                                className="border-moss-gold-border bg-moss-gold-soft text-moss-gold"
                              >
                                Active
                              </Badge>
                            )}
                          </div>
                          {status.cancelAtPeriodEnd && status.currentPeriodEnd && (
                            <p className="mt-1 text-[12.5px] text-muted-foreground">
                              Ends {formatDate(status.currentPeriodEnd)}
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="text-[12.5px] text-moss-subtle">Monthly questions</p>
                          <p className="mt-0.5 text-[16px] font-semibold text-foreground">
                            {status.usage.limit === null
                              ? 'Unlimited'
                              : `${status.usage.used} / ${status.usage.limit}`}
                          </p>
                          <p className="mt-1 text-[12.5px] text-muted-foreground">
                            Resets {formatDate(status.usage.periodEnd)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-3">
                        {!isPro && (
                          <Button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={handleUpgrade}
                            className={primaryButtonClass}
                          >
                            {busyAction === 'checkout'
                              ? 'Opening checkout…'
                              : `Upgrade to Pro (${priceLabel})`}
                          </Button>
                        )}
                        {status.canManage && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busyAction !== null}
                            onClick={handleManage}
                            className={secondaryButtonClass}
                          >
                            {busyAction === 'portal' ? 'Opening portal…' : 'Manage subscription'}
                          </Button>
                        )}
                      </div>
                    </>
                  ) : null}
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  )
}
