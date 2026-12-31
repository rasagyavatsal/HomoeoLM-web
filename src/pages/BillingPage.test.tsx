import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  user: null as null | {
    uid: string
    email: string
    emailVerified: boolean
    isAnonymous: boolean
    getIdToken: () => Promise<string>
    reload: () => Promise<void>
  },
  signOut: vi.fn(async () => {}),
  fetchClientConfig: vi.fn(),
  fetchBillingStatus: vi.fn(),
  listener: null as null | ((user: unknown) => void),
}))

vi.mock('firebase/auth', () => ({
  EmailAuthProvider: { credential: vi.fn() },
  GoogleAuthProvider: class {
    static credentialFromError = vi.fn(() => null)
  },
  browserLocalPersistence: {},
  browserPopupRedirectResolver: {},
  browserSessionPersistence: {},
  connectAuthEmulator: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  getAuth: vi.fn(() => ({ currentUser: mockState.user, useDeviceLanguage() {} })),
  getRedirectResult: vi.fn(async () => null),
  indexedDBLocalPersistence: {},
  initializeAuth: vi.fn(() => ({ currentUser: mockState.user, useDeviceLanguage() {} })),
  linkWithCredential: vi.fn(),
  linkWithPopup: vi.fn(),
  onIdTokenChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    mockState.listener = cb
    cb(mockState.user)
    return () => {
      mockState.listener = null
    }
  },
  sendEmailVerification: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(async () => {}),
  signInWithCredential: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: (...args: unknown[]) => mockState.signOut(...(args as [])),
}))

vi.mock('@/lib/billing', () => ({
  ApiError: class ApiError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
  createCheckoutSession: vi.fn(),
  createPortalSession: vi.fn(),
  fetchBillingStatus: (...args: unknown[]) => mockState.fetchBillingStatus(...args),
  fetchClientConfig: () => mockState.fetchClientConfig(),
  freshIdToken: async () => 'token-alice',
  initFirebaseAuth: () => ({ currentUser: mockState.user }),
}))

import { ApiError } from '@/lib/billing'
import { BillingPage } from '@/pages/BillingPage'

describe('BillingPage', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/billing')
    sessionStorage.clear()
    mockState.signOut.mockClear()
    mockState.fetchBillingStatus.mockReset()
    mockState.user = {
      uid: 'u1',
      email: 'alice@example.com',
      emailVerified: true,
      isAnonymous: false,
      getIdToken: async () => 'token-alice',
      reload: async () => {},
    }
    mockState.fetchClientConfig.mockResolvedValue({
      billingEnabled: true,
      minAndroidVersionCode: 0,
      auth: { apiKey: 'k', authDomain: 'd', projectId: 'p' },
    })
    mockState.fetchBillingStatus.mockResolvedValue({
      enabled: true,
      plan: 'free',
      status: 'none',
      cancelAtPeriodEnd: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      usage: { used: 1, limit: 15, periodEnd: '2027-01-01T00:00:00.000Z' },
      priceLabel: '₹999 / month',
      canManage: false,
    })
  })

  it('clears pending guest merge token when signing out from /billing', async () => {
    sessionStorage.setItem('HomoeoLM.pendingMerge', 'stale-anon-token')
    render(<BillingPage />)
    const signOutButton = await screen.findByRole('button', { name: 'Sign out' })
    fireEvent.click(signOutButton)
    expect(sessionStorage.getItem('HomoeoLM.pendingMerge')).toBeNull()
    expect(mockState.signOut).toHaveBeenCalledTimes(1)
  })

  it('does not show confirming notice alongside a server error on checkout return', async () => {
    window.history.replaceState({}, '', '/billing?checkout=return')
    mockState.fetchBillingStatus.mockRejectedValue(new ApiError('Server boom.', 500))
    render(<BillingPage />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Server boom.'))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('hides Google sign-in and password input when switching to reset password mode', async () => {
    mockState.user = null
    render(<BillingPage />)
    const forgot = await screen.findByRole('button', { name: 'Forgot password?' })
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    fireEvent.click(forgot)
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    expect(screen.getByText(/send you a reset link/i)).toBeInTheDocument()
  })
})
