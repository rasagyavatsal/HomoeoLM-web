import { type FormEvent, useEffect, useId, useRef, useState } from 'react'

import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { errorMessage } from './http.ts'
import { type AuthClient, authErrorMessage } from './auth.ts'
import { Dialog } from './Dialog.tsx'
import { GoogleMark } from './icons.tsx'
import { LegalLinks } from './Legal.tsx'

type Mode = 'sign-in' | 'sign-up' | 'reset'

const TITLES: Record<Mode, string> = {
  'sign-in': 'Sign in',
  'sign-up': 'Create an account',
  reset: 'Reset your password',
}

export function AuthDialog({
  auth,
  onClose,
  notice,
}: {
  auth: AuthClient
  /** Omit to require sign-in before entering the app. */
  onClose?: (() => void) | undefined
  notice?: string | null
}) {
  const emailId = useId()
  const passwordId = useId()
  const emailInput = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<Mode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [working, setWorking] = useState(false)

  useEffect(() => {
    auth.prepareGoogleSignIn?.()
  }, [auth])

  async function attempt(action: () => Promise<void>, after: (() => void) | undefined = onClose) {
    setWorking(true)
    setError(null)
    try {
      await action()
      after?.()
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (mode === 'reset') void attempt(() => auth.resetPassword(email.trim()), () => setSent(true))
    else if (mode === 'sign-up') void attempt(() => auth.signUp(email.trim(), password))
    else void attempt(() => auth.signIn(email.trim(), password))
  }

  function switchTo(next: Mode) {
    setMode(next)
    setPassword('')
    setError(null)
    setSent(false)
    queueMicrotask(() => emailInput.current?.focus())
  }

  return (
    <Dialog
      title={TITLES[mode]}
      description={
        mode === 'reset'
          ? "Enter your email address and we'll send you a link to reset your password."
          : 'Sign in to HomoeoLM with Google or a verified email address to ask questions and sync your chats.'
      }
      onClose={onClose}
    >
      {notice && !error && !sent && (
        <Alert
          role="status"
          className="rounded-[10px] border-moss-primary-border bg-moss-primary-soft px-3 py-2 text-[0.8125rem] text-primary"
        >
          {notice}
        </Alert>
      )}
      {mode !== 'reset' && (
        <>
          <Button
            type="button"
            variant="outline"
            className="h-10 w-full rounded-[10px] border-moss-border-strong bg-moss-raised text-[0.8125rem] font-medium hover:bg-moss-selected dark:border-moss-border-strong dark:bg-moss-raised dark:hover:bg-moss-selected"
            onClick={() => void attempt(() => auth.signInWithGoogle())}
            disabled={working}
          >
            <GoogleMark /> Continue with Google
          </Button>
          <FieldSeparator className="my-0 text-xs *:data-[slot=field-separator-content]:bg-popover *:data-[slot=field-separator-content]:text-moss-subtle">
            or with email
          </FieldSeparator>
        </>
      )}

      <form onSubmit={submit}>
        <FieldGroup className="gap-3">
          <Field className="gap-1.5">
            <FieldLabel htmlFor={emailId} className="text-[0.8125rem] font-medium text-foreground">
              Email
            </FieldLabel>
            <Input
              id={emailId}
              ref={emailInput}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              data-autofocus
              className="h-11 rounded-[10px] border-moss-border-strong bg-card px-3 text-[0.9375rem] focus-visible:border-primary focus-visible:ring-0 dark:bg-card"
            />
          </Field>

          {mode !== 'reset' && (
            <Field className="gap-1.5">
              <FieldLabel htmlFor={passwordId} className="text-[0.8125rem] font-medium text-foreground">
                Password
              </FieldLabel>
              <Input
                id={passwordId}
                type="password"
                autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
                required
                minLength={mode === 'sign-up' ? 6 : undefined}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-11 rounded-[10px] border-moss-border-strong bg-card px-3 text-[0.9375rem] focus-visible:border-primary focus-visible:ring-0 dark:bg-card"
              />
            </Field>
          )}

          {error && (
            <Alert
              variant="destructive"
              className="rounded-[10px] border-moss-danger-border bg-moss-danger-soft px-3 py-2 text-[0.8125rem] text-destructive"
            >
              {error}
            </Alert>
          )}
          {sent && (
            <Alert
              role="status"
              className="rounded-[10px] border-moss-primary-border bg-moss-primary-soft px-3 py-2 text-[0.8125rem] text-primary"
            >
              If an account uses {email.trim()}, a reset link is on its way.
            </Alert>
          )}

          <Button
            type="submit"
            className="h-11 w-full rounded-[10px] bg-primary text-[0.8125rem] font-medium text-primary-foreground hover:bg-moss-primary-hover"
            disabled={working}
          >
            {mode === 'reset' ? 'Send reset link' : TITLES[mode]}
          </Button>
        </FieldGroup>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-muted-foreground">
        {mode === 'sign-in' && (
          <>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-[0.8125rem] font-medium text-primary"
              onClick={() => switchTo('reset')}
            >
              Forgot password?
            </Button>
            <span>
              New here?{' '}
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-[0.8125rem] font-medium text-primary"
                onClick={() => switchTo('sign-up')}
              >
                Create an account
              </Button>
            </span>
          </>
        )}
        {mode !== 'sign-in' && (
          <span>
            {mode === 'sign-up' ? 'Already have an account? ' : ''}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-[0.8125rem] font-medium text-primary"
              onClick={() => switchTo('sign-in')}
            >
              {mode === 'sign-up' ? 'Sign in' : 'Back to sign in'}
            </Button>
          </span>
        )}
      </div>

      {mode !== 'reset' && (
        <p className="text-xs text-moss-subtle">
          By continuing, you agree to the <LegalLinks />.
        </p>
      )}
    </Dialog>
  )
}

/** Mandatory gate shown for email/password accounts until the address is verified. */
export function VerifyEmailDialog({
  email,
  auth,
  onSignOut,
  onDeleteAccount,
}: {
  email: string | null
  auth: AuthClient
  onSignOut: () => void
  onDeleteAccount: () => Promise<void>
}) {
  const [working, setWorking] = useState<'check' | 'resend' | 'delete' | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function checkVerification() {
    setWorking('check')
    setError(null)
    setStatus(null)
    try {
      const verified = await auth.refresh()
      if (!verified) {
        setStatus('Your email address is not verified yet. Open the link in your inbox and try again.')
      }
    } catch (caught) {
      setError(authErrorMessage(caught) ?? 'Could not check verification status. Please try again.')
    } finally {
      setWorking(null)
    }
  }

  async function resend() {
    setWorking('resend')
    setError(null)
    setStatus(null)
    try {
      await auth.sendVerification()
      setStatus(`A new verification link was sent to ${email ?? 'your email address'}.`)
    } catch (caught) {
      setError(authErrorMessage(caught) ?? 'The link could not be sent. Please try again.')
    } finally {
      setWorking(null)
    }
  }

  async function confirmDelete() {
    setWorking('delete')
    setError(null)
    try {
      await onDeleteAccount()
    } catch (caught) {
      setError(errorMessage(caught))
      setWorking(null)
    }
  }

  if (confirmingDelete) {
    return (
      <Dialog
        title="Delete your account?"
        description="This permanently deletes the account and every chat saved to it. It cannot be undone."
        onClose={() => {
          if (working === null) {
            setConfirmingDelete(false)
            setError(null)
          }
        }}
      >
        {error && (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-moss-danger-border bg-moss-danger-soft px-3 py-2 text-[0.8125rem] text-destructive"
          >
            {error}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            className="rounded-[10px] hover:bg-moss-selected"
            onClick={() => {
              setConfirmingDelete(false)
              setError(null)
            }}
            disabled={working !== null}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="rounded-[10px] bg-destructive text-destructive-foreground hover:bg-moss-danger-hover dark:bg-destructive dark:hover:bg-moss-danger-hover"
            onClick={() => void confirmDelete()}
            disabled={working !== null}
          >
            {working === 'delete' ? 'Deleting…' : 'Delete account'}
          </Button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog
      title="Verify your email"
      description={
        <>
          We sent a verification link to <strong className="font-semibold text-foreground">{email ?? 'your email address'}</strong>. Open the link to ask
          questions and sync your chats.
        </>
      }
    >
      {error && (
        <Alert
          variant="destructive"
          className="rounded-[10px] border-moss-danger-border bg-moss-danger-soft px-3 py-2 text-[0.8125rem] text-destructive"
        >
          {error}
        </Alert>
      )}
      {status && (
        <Alert
          role="status"
          className="rounded-[10px] border-moss-primary-border bg-moss-primary-soft px-3 py-2 text-[0.8125rem] text-primary"
        >
          {status}
        </Alert>
      )}

      <div className="flex flex-col gap-2">
        <Button
          type="button"
          className="h-10 w-full rounded-[10px] bg-primary text-[0.8125rem] font-medium text-primary-foreground hover:bg-moss-primary-hover"
          onClick={() => void checkVerification()}
          disabled={working !== null}
          data-autofocus
        >
          {working === 'check' ? 'Checking…' : 'I verified my email'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full rounded-[10px] border-moss-border-strong bg-moss-raised text-[0.8125rem] font-medium hover:bg-moss-selected dark:border-moss-border-strong dark:bg-moss-raised dark:hover:bg-moss-selected"
          onClick={() => void resend()}
          disabled={working !== null}
        >
          {working === 'resend' ? 'Sending…' : 'Resend verification email'}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-muted-foreground">
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-[0.8125rem] font-medium text-primary"
          onClick={onSignOut}
          disabled={working !== null}
        >
          Sign out
        </Button>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-[0.8125rem] font-medium text-destructive"
          onClick={() => {
            setConfirmingDelete(true)
            setError(null)
            setStatus(null)
          }}
          disabled={working !== null}
        >
          Delete account…
        </Button>
      </div>

      <p className="text-xs text-moss-subtle">
        By continuing, you agree to the <LegalLinks />.
      </p>
    </Dialog>
  )
}
