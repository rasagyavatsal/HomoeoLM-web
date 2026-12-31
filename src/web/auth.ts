/** Sign-in through Firebase Authentication, loaded only when the server has accounts. */

import type { AuthConfig } from './contracts.ts'
import { ShownError } from './http.ts'
import { readStorage, writeStorage } from '../lib/storage.ts'

export interface Account {
  uid: string
  email: string | null
  name: string | null
  /** Chats sync only once the email address is verified; Google sign-ins always are. */
  verified: boolean
  /** Whether this is a silent guest session backed by Firebase Anonymous Auth. */
  anonymous: boolean
}

export interface AuthClient {
  /** Calls `listener` with the signed-in account, or null, now and after every change. */
  subscribe(listener: (account: Account | null) => void): () => void
  /** A current ID token for the API, optionally bound to the account that queued the request. */
  token(expectedUid?: string): Promise<string>
  /** Start a silent anonymous guest session when no user is signed in yet. */
  signInAnonymously(): Promise<void>
  /** The previous anonymous session's ID token waiting to be merged into the signed-in account, if any. */
  pendingMergeToken(): string | null
  /** Forget `token` once its anonymous session has been merged. */
  clearPendingMergeToken(token: string): void
  /** Pre-warm the popup resolver when the sign-in UI opens so Google popups open immediately on click. */
  prepareGoogleSignIn?(): void
  signIn(email: string, password: string): Promise<void>
  /** Create the account (linking any anonymous guest session) and send its email verification link. */
  signUp(email: string, password: string): Promise<void>
  signInWithGoogle(): Promise<void>
  /** Send the signed-in account another email verification link. */
  sendVerification(): Promise<void>
  /** Check whether the email address has been verified since sign-in, perhaps in another tab. */
  refresh(): Promise<boolean>
  resetPassword(email: string): Promise<void>
  signOut(): Promise<void>
}

const PENDING_MERGE_KEY = 'HomoeoLM.pendingMerge'
let fallbackPendingMerge: string | null = null
let actionsPromise: Promise<typeof import('./firebase-auth-actions.ts')> | null = null

function loadAuthActions() {
  actionsPromise ??= import('./firebase-auth-actions.ts')
  return actionsPromise
}

export function preloadAuthCore(): void {
  void import('./firebase-auth-core.ts').catch(() => {})
}

export function rememberPendingMergeToken(token: string | null): void {
  fallbackPendingMerge = token
  try {
    writeStorage(sessionStorage, PENDING_MERGE_KEY, token)
  } catch {
    // Fallback remains in memory when sessionStorage is unavailable.
  }
}

export function getPendingMergeToken(): string | null {
  try {
    return readStorage(sessionStorage, PENDING_MERGE_KEY) ?? fallbackPendingMerge
  } catch {
    return fallbackPendingMerge
  }
}

export function clearPendingMergeToken(token: string): void {
  if (getPendingMergeToken() === token) rememberPendingMergeToken(null)
}

export async function connectAuth(config: AuthConfig): Promise<AuthClient> {
  const { initFirebaseAuthCore, onIdTokenChanged, signOut } = await import('./firebase-auth-core.ts')
  const auth = initFirebaseAuthCore(config)

  let anonInFlight: Promise<void> | null = null
  let refreshing: Promise<boolean> | null = null
  let isRefreshing = false
  let popupPrepared = false
  const listeners = new Set<(account: Account | null) => void>()

  const toAccount = (user: typeof auth.currentUser): Account | null =>
    user && {
      uid: user.uid,
      email: user.email,
      name: user.displayName,
      verified: user.emailVerified,
      anonymous: user.isAnonymous,
    }

  const notifyAll = () => {
    const snapshot = toAccount(auth.currentUser)
    for (const listener of listeners) listener(snapshot)
  }

  const currentAnonymousToken = async (): Promise<string | null> => {
    const user = auth.currentUser
    if (!user?.isAnonymous) return null
    try {
      return await user.getIdToken(false)
    } catch {
      return null
    }
  }

  return {
    // ID token changes include sign-in, sign-out, and the refresh after an email is verified.
    // While `refresh()` is upgrading an unverified session, wait until `getIdToken(true)` completes
    // so downstream API calls carry `email_verified: true` instead of the stale token from `reload()`.
    subscribe: (listener) => {
      listeners.add(listener)
      const unsubscribe = onIdTokenChanged(auth, (user) => {
        if (isRefreshing && user?.emailVerified) return
        listener(toAccount(user))
      })
      return () => {
        listeners.delete(listener)
        unsubscribe()
      }
    },
    async token(expectedUid) {
      if (refreshing) await refreshing
      const user = auth.currentUser
      if (!user || (expectedUid !== undefined && user.uid !== expectedUid)) throw new ShownError('Please sign in again.')
      if (user.emailVerified && !user.isAnonymous) {
        const result = await user.getIdTokenResult()
        if (result.claims.email_verified !== true) return user.getIdToken(true)
        return result.token
      }
      return user.getIdToken()
    },
    async signInAnonymously() {
      if (auth.currentUser) return
      if (!anonInFlight) {
        anonInFlight = loadAuthActions()
          .then((actions) => actions.signInAnonymously(auth))
          .then(() => {})
          .finally(() => {
            anonInFlight = null
          })
      }
      await anonInFlight
    },
    pendingMergeToken: getPendingMergeToken,
    clearPendingMergeToken,
    prepareGoogleSignIn() {
      if (popupPrepared) return
      popupPrepared = true
      void loadAuthActions()
        .then((actions) => actions.getRedirectResult(auth, actions.browserPopupRedirectResolver))
        .catch(() => {})
    },
    async signIn(email, password) {
      const [actions, anonToken] = await Promise.all([loadAuthActions(), currentAnonymousToken()])
      if (anonToken) rememberPendingMergeToken(anonToken)
      try {
        await actions.signInWithEmailAndPassword(auth, email, password)
      } catch (error) {
        if (anonToken) clearPendingMergeToken(anonToken)
        throw error
      }
    },
    async signUp(email, password) {
      const actions = await loadAuthActions()
      const anonymous = auth.currentUser?.isAnonymous ? auth.currentUser : null
      const user = anonymous
        ? (await actions.linkWithCredential(anonymous, actions.EmailAuthProvider.credential(email, password))).user
        : (await actions.createUserWithEmailAndPassword(auth, email, password)).user
      // The account exists either way; a link that fails to send can be sent again from the menu.
      await actions.sendEmailVerification(user).catch(() => {})
    },
    async signInWithGoogle() {
      const actions = await loadAuthActions()
      const provider = new actions.GoogleAuthProvider()
      const resolver = actions.browserPopupRedirectResolver
      const anonymous = auth.currentUser?.isAnonymous ? auth.currentUser : null
      if (!anonymous) {
        await actions.signInWithPopup(auth, provider, resolver)
        return
      }
      try {
        await actions.linkWithPopup(anonymous, provider, resolver)
      } catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
        if (code !== 'auth/credential-already-in-use' && code !== 'auth/email-already-in-use') {
          throw error
        }
        // This Google account already exists: sign into it and merge the anonymous guest session on the server.
        const anonToken = await currentAnonymousToken()
        if (anonToken) rememberPendingMergeToken(anonToken)
        try {
          const existingCredential = actions.GoogleAuthProvider.credentialFromError(
            error as Parameters<typeof actions.GoogleAuthProvider.credentialFromError>[0],
          )
          if (existingCredential) {
            await actions.signInWithCredential(auth, existingCredential)
          } else {
            await actions.signInWithPopup(auth, provider, resolver)
          }
        } catch (signInError) {
          if (anonToken) clearPendingMergeToken(anonToken)
          throw signInError
        }
      }
    },
    async sendVerification() {
      const user = auth.currentUser
      if (!user) throw new ShownError('Please sign in again.')
      const actions = await loadAuthActions()
      await actions.sendEmailVerification(user)
    },
    async refresh() {
      const user = auth.currentUser
      if (!user) return false
      if (user.emailVerified) return true
      if (!refreshing) {
        isRefreshing = true
        refreshing = (async () => {
          await user.reload()
          // Fetch a fresh ID token with the verified claim before callers hit the API.
          if (user.emailVerified) await user.getIdToken(true)
          return user.emailVerified
        })().finally(() => {
          isRefreshing = false
          refreshing = null
          notifyAll()
        })
      }
      return refreshing
    },
    async resetPassword(email) {
      const actions = await loadAuthActions()
      await actions.sendPasswordResetEmail(auth, email)
    },
    async signOut() {
      rememberPendingMergeToken(null)
      await signOut(auth)
    },
  }
}

const AUTH_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'The email or password is incorrect.',
  'auth/wrong-password': 'The email or password is incorrect.',
  'auth/user-not-found': 'The email or password is incorrect.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/credential-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/weak-password': 'Choose a password of at least 6 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
  'auth/network-request-failed': 'The sign-in service could not be reached. Check your connection.',
  'auth/popup-blocked': 'Allow pop-ups for this site to sign in with Google.',
  'auth/operation-not-allowed': 'This way of signing in is not available.',
  'auth/user-disabled': 'This account has been disabled.',
}

// Closing the Google pop-up is a choice, not a failure.
const SILENT_CODES = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request'])

/** A message for a failed sign-in, or null when there is nothing to report. */
export function authErrorMessage(error: unknown): string | null {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (SILENT_CODES.has(code)) return null
  if (error instanceof ShownError) return error.message
  return AUTH_MESSAGES[code] ?? 'Signing in failed. Please try again.'
}
