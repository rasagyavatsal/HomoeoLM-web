import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

import { version } from '../../package.json'
import type { AnswerRatings, Feedback, SavedChat } from './contracts.ts'
import App from './App.tsx'
import type { Account, AuthClient } from './auth.ts'
import { NOTICE_KEY } from './PractitionerNotice.tsx'
import { salutationAt } from './greetings.ts'
import { AccountLibrary, LocalLibrary } from './library.ts'
import { answerStream, json } from './test/fakes.ts'

const ALICE: Account = { uid: 'alice', email: 'alice@example.com', name: null, verified: true, anonymous: false }
const GUEST_ANON: Account = { uid: 'anon-1', email: null, name: null, verified: false, anonymous: true }

/** A fake Firebase client whose sign-in succeeds unless `failWith` is set. */
const fake = vi.hoisted(() => {
  const state = {
    account: null as Account | null,
    listeners: new Set<(account: Account | null) => void>(),
    failWith: null as { code: string } | null,
    verificationsSent: 0,
    pendingMerge: null as string | null,
    anonSignIns: 0,
    set(account: Account | null) {
      state.account = account
      for (const listener of state.listeners) listener(account)
    },
  }
  return state
})

vi.mock('./auth.ts', async (original) => ({
  ...(await original<typeof import('./auth.ts')>()),
  connectAuth: async (): Promise<AuthClient> => {
    const signIn = async () => {
      if (fake.failWith) throw fake.failWith
      if (fake.account?.anonymous) fake.pendingMerge = `token-${fake.account.uid}`
      fake.set(ALICE)
    }
    return {
      subscribe(listener) {
        fake.listeners.add(listener)
        listener(fake.account)
        return () => fake.listeners.delete(listener)
      },
      token: async () => `token-${fake.account?.uid}`,
      signInAnonymously: async () => {
        fake.anonSignIns++
        fake.set(GUEST_ANON)
      },
      pendingMergeToken: () => fake.pendingMerge,
      clearPendingMergeToken: (token) => {
        if (fake.pendingMerge === token) fake.pendingMerge = null
      },
      signIn,
      signUp: async () => {
        fake.verificationsSent++
        fake.set({ uid: 'alice', email: 'alice@example.com', name: null, verified: false, anonymous: false })
      },
      signInWithGoogle: signIn,
      sendVerification: async () => {
        fake.verificationsSent++
      },
      refresh: async () => Boolean(fake.account?.verified),
      resetPassword: async () => {},
      signOut: async () => {
        fake.pendingMerge = null
        fake.set(null)
      },
    }
  },
}))

/** The API with accounts and optional billing, keeping each user's chats in memory. */
function serve({ chat = [] as (() => Response)[], billingEnabled = false } = {}) {
  const store = new Map<string, Map<string, SavedChat>>()
  const feedback = new Map<string, Feedback>()
  const requests: string[] = []
  const server = { store, feedback, requests, feedbackFails: false }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    requests.push(`${method} ${path}`)
    if (path === '/api/warmup') return json({ status: 'ok', warmed: true })
    if (path === '/api/books') return json({ books: [] })
    if (path === '/api/config') {
      return json({
        auth: { apiKey: 'key', authDomain: 'x.firebaseapp.com', projectId: 'x' },
        minAndroidVersionCode: 0,
        billingEnabled,
      })
    }
    if (path === '/api/chat') return chat.shift()!()

    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer token-', '')
    if (!token || token === 'undefined') return json({ detail: 'Please sign in again.' }, 401)
    if (path === '/api/billing/status') {
      return json({
        enabled: billingEnabled,
        plan: 'free',
        status: 'none',
        cancelAtPeriodEnd: false,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        usage: { used: 3, limit: 15, periodEnd: '2027-01-01T00:00:00.000Z' },
        priceLabel: '₹999 / month',
        canManage: false,
      })
    }
    if (path === '/api/account/merge' && method === 'POST') {
      const from = (JSON.parse(init?.body as string) as { fromToken: string }).fromToken.replace('token-', '')
      const source = store.get(from)
      const target = store.get(token) ?? new Map<string, SavedChat>()
      if (source) {
        for (const [id, saved] of source) if (!target.has(id)) target.set(id, saved)
        store.delete(from)
      }
      store.set(token, target)
      return new Response(null, { status: 204 })
    }
    const chats = store.get(token) ?? new Map<string, SavedChat>()
    store.set(token, chats)
    const ratedChat = path.match(/^\/api\/chats\/(.+)\/feedback$/)?.[1]
    const id = ratedChat ? undefined : path.match(/^\/api\/chats\/(.+)$/)?.[1]
    const feedbackId = path.match(/^\/api\/feedback\/(.+)$/)?.[1]

    if (ratedChat) {
      const prefix = `${token}/${ratedChat}-`
      const ratings = [...feedback].filter(([key]) => key.startsWith(prefix))
      const rated = ({ rating, sources, reasons, comment }: Feedback): AnswerRatings => ({
        answer: rating,
        sources: Object.fromEntries(sources.flatMap((source, index) => (source.rating ? [[index + 1, source.rating]] : []))),
        reasons,
        comment,
      })
      return json({ ratings: Object.fromEntries(ratings.map(([key, saved]) => [key.slice(prefix.length), rated(saved)])) })
    }

    if (feedbackId && method === 'PUT') {
      if (server.feedbackFails) return json({ detail: 'Ratings are down.' }, 500)
      feedback.set(`${token}/${feedbackId}`, JSON.parse(init?.body as string) as Feedback)
      return new Response(null, { status: 204 })
    }

    if (path === '/api/chats') {
      const list = [...chats].map(([chatId, { title, updatedAt }]) => ({ id: chatId, title, updatedAt }))
      return json({ chats: list.sort((a, b) => b.updatedAt - a.updatedAt) })
    }
    if (path === '/api/account' && method === 'DELETE') {
      store.delete(token)
      return new Response(null, { status: 204 })
    }
    if (id && method === 'PUT') {
      const saved = JSON.parse(init?.body as string) as SavedChat
      chats.set(id, saved)
      return json({ id, title: saved.title, updatedAt: saved.updatedAt })
    }
    if (id && method === 'GET') {
      const saved = chats.get(id)
      return saved ? json({ messages: saved.messages, history: saved.history, updatedAt: saved.updatedAt }) : json({ detail: 'Chat not found.' }, 404)
    }
    if (id && method === 'DELETE') {
      chats.delete(id)
      const prefix = `${token}/${id}-`
      for (const key of [...feedback.keys()]) {
        if (key.startsWith(prefix)) feedback.delete(key)
      }
      return new Response(null, { status: 204 })
    }
    return json({ detail: 'Not Found' }, 404)
  })
  return server
}

function sidebar() {
  return screen.getByRole('navigation', { name: 'Chats' })
}

async function openSignInDialog() {
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
  return screen.findByRole('dialog', { name: 'Sign in' })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(NOTICE_KEY, 'seen')
  fake.account = null
  fake.listeners.clear()
  fake.failWith = null
  fake.verificationsSent = 0
  fake.pendingMerge = null
  fake.anonSignIns = 0
})

it('shows the open homepage when signed out, prompts to sign in on submit while preserving the draft, and shows the reference notice only after sign-in', async () => {
  localStorage.removeItem(NOTICE_KEY)
  const { requests } = serve()
  render(<App />)

  const composer = await screen.findByRole('textbox', { name: 'Your question' })
  expect(screen.queryByRole('dialog', { name: 'Sign in' })).not.toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'Historical reference only' })).not.toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: 'Chats' })).toBeInTheDocument()
  expect(screen.getByText('Your chats will appear here.')).toBeInTheDocument()
  expect(document.querySelector('.welcome-emblem')).toBeNull()
  expect(document.querySelector('.home-footer')).toBeNull()

  // Entering a prompt opens a dismissible sign-in dialog without sending /api/chat or clearing the draft.
  await userEvent.type(composer, 'Pulsatilla keynotes?{Enter}')
  expect(requests).not.toContain('POST /api/chat')
  const dialog = await screen.findByRole('dialog', { name: 'Sign in' })
  expect(dialog).not.toHaveAttribute('data-mandatory')
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument()

  // Closing the dialog returns to the homepage with the typed prompt intact.
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: 'Sign in' })).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('Pulsatilla keynotes?')

  // Submitting again and completing sign-in carries the draft into the workspace and reveals the reference notice.
  await userEvent.click(screen.getByRole('button', { name: 'Send question' }))
  const reopened = await screen.findByRole('dialog', { name: 'Sign in' })
  await userEvent.type(within(reopened).getByLabelText('Email'), 'alice@example.com')
  await userEvent.type(within(reopened).getByLabelText('Password'), 'secret123')
  await userEvent.click(within(reopened).getByRole('button', { name: 'Sign in' }))

  const referenceDialog = await screen.findByRole('dialog', { name: 'Historical reference only' })
  expect(referenceDialog).toBeInTheDocument()
  await userEvent.click(within(referenceDialog).getByRole('button', { name: 'I understand' }))
  expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('Pulsatilla keynotes?')
})

it('prompts anonymous sessions to sign in on submit and merges legacy chats on sign-in', async () => {
  fake.account = GUEST_ANON
  await new LocalLibrary().save({
    id: 'local-1',
    title: 'Saved before signing in',
    updatedAt: 1,
    messages: [
      { id: 0, role: 'user', content: 'Saved before signing in' },
      { id: 1, role: 'assistant', content: 'Answer.' },
    ],
    history: [],
  })
  const { store, requests } = serve()
  render(<App />)

  await userEvent.type(await screen.findByRole('textbox', { name: 'Your question' }), 'Ask as anon{Enter}')
  expect(requests).not.toContain('POST /api/chat')
  const dialog = await screen.findByRole('dialog', { name: 'Sign in' })

  await userEvent.type(within(dialog).getByLabelText('Email'), 'alice@example.com')
  await userEvent.type(within(dialog).getByLabelText('Password'), 'secret123')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByRole('button', { name: 'alice@example.com' })).toBeInTheDocument()
  await waitFor(() => expect(requests).toContain('POST /api/account/merge'))
  expect(store.get('alice')?.get('local-1')?.title).toBe('Saved before signing in')
  expect(await within(sidebar()).findByRole('button', { name: 'Saved before signing in' })).toBeInTheDocument()
  expect(await new LocalLibrary().list()).toEqual([])
  expect(fake.anonSignIns).toBe(0)
})

it('finishes loading the chat library if Firebase refreshes the same account during a merge', async () => {
  fake.account = ALICE
  fake.pendingMerge = 'token-guest'
  const { requests } = serve()
  let finish!: () => void
  const merging = new Promise<void>((resolve) => { finish = resolve })
  const merge = vi.spyOn(AccountLibrary.prototype, 'merge').mockReturnValueOnce(merging)
  render(<App />)
  await waitFor(() => expect(merge).toHaveBeenCalledOnce())
  await act(async () => fake.set({ ...ALICE }))
  await act(async () => finish())
  expect(merge).toHaveBeenCalledOnce()
  expect(requests).toContain('GET /api/chats')
  expect(screen.getByText('Your chats will appear here.')).toBeInTheDocument()
})

it('personalizes the greeting with the signed-in reader name', async () => {
  fake.account = {
    uid: 'u1',
    email: 'rasagya@example.com',
    name: 'Rasagya Vatsal',
    verified: true,
    anonymous: false,
  }
  serve()
  render(<App />)

  const expected = `${salutationAt(new Date().getHours())}, Rasagya`
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(expected)
})

it('saves answers to the account and reopens them', async () => {
  fake.account = ALICE
  const { store } = serve({ chat: [() => answerStream('Synced answer.', [], 'Synced?')] })
  const { unmount } = render(<App />)

  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Synced?{Enter}')
  await screen.findByText('Synced answer.')

  await waitFor(() => expect([...(store.get('alice')?.values() ?? [])]).toHaveLength(1))
  const [saved] = store.get('alice')!.values()
  expect(saved).toMatchObject({ title: 'Synced?', history: [{ role: 'user', content: 'Synced?' }, { role: 'assistant' }] })

  unmount()
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Synced?' })).toBeInTheDocument()
})

it('recovers an answer after a failed save and only retries the save on reload', async () => {
  fake.account = ALICE
  const { store, requests } = serve({ chat: [() => answerStream('Keep this answer.', [], 'Keep?')] })
  vi.spyOn(AccountLibrary.prototype, 'save').mockRejectedValueOnce(new TypeError('Offline'))
  const { unmount } = render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Keep?{Enter}')
  await screen.findByText(/This chat could not be saved/)
  expect(store.get('alice')?.size).toBe(0)
  unmount()
  render(<App />)
  expect(await screen.findByText('Keep this answer.')).toBeInTheDocument()
  await waitFor(() => expect(store.get('alice')?.size).toBe(1))
  expect(requests.filter((item) => item === 'POST /api/chat')).toHaveLength(1)
  expect(localStorage.getItem('HomoeoLM.pending.v1')).toBeNull()
  expect(await within(sidebar()).findByRole('button', { name: 'Keep?' })).toBeInTheDocument()
})

it('does not show or resave a pending answer for another account on reload', async () => {
  fake.account = ALICE
  localStorage.setItem('HomoeoLM.openChat', 'pending')
  localStorage.setItem('HomoeoLM.pending.v1', JSON.stringify({
    id: 'pending', ownerId: 'other', title: 'Earlier chat', updatedAt: 2,
    messages: [{ id: 0, role: 'user', content: 'Earlier question' }, { id: 1, role: 'assistant', content: 'Earlier answer' }],
    history: [],
  }))
  const { store } = serve()
  render(<App />)
  await screen.findByText('Your chats will appear here.')
  expect(screen.queryByText('Earlier answer')).not.toBeInTheDocument()
  expect(store.get('alice')?.size).toBe(0)
})

it('never overwrites a changed conversation on a retry from browser storage', async () => {
  fake.account = ALICE
  const { store } = serve()
  const saved: SavedChat = {
    title: 'Other device', updatedAt: 10, history: [],
    messages: [{ id: 0, role: 'user', content: 'Server question' }, { id: 1, role: 'assistant', content: 'Server answer' }],
  }
  store.set('alice', new Map([['same-id', saved]]))
  localStorage.setItem('HomoeoLM.openChat', 'same-id')
  localStorage.setItem('HomoeoLM.pending.v1', JSON.stringify({
    id: 'same-id', ownerId: 'alice', title: 'Different conversation', updatedAt: 20,
    messages: [
      { id: 0, role: 'user', content: 'Old question' }, { id: 1, role: 'assistant', content: 'Old answer' },
      { id: 2, role: 'user', content: 'Other question' }, { id: 3, role: 'assistant', content: 'Other answer' },
    ],
    history: [],
  }))
  const save = vi.spyOn(AccountLibrary.prototype, 'save')
  render(<App />)
  expect(await screen.findByText('Server answer')).toBeInTheDocument()
  expect(save).not.toHaveBeenCalled()
})

it('keeps an answer saved while the initial list is loading', async () => {
  fake.account = ALICE
  serve({ chat: [() => answerStream('New answer.')] })
  let release!: () => void
  vi.spyOn(AccountLibrary.prototype, 'list').mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => { release = resolve })
    return [{ id: 'existing', title: 'Older chat', updatedAt: 1 }]
  })
  render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'New question?{Enter}')
  await screen.findByText('New answer.')
  const chats = within(sidebar())
  expect(await chats.findByRole('button', { name: 'New question?' })).toBeInTheDocument()
  await act(async () => release())
  expect(await chats.findByRole('button', { name: 'Older chat' })).toBeInTheDocument()
  expect(chats.getAllByRole('button', { name: 'New question?' })).toHaveLength(1)
})

it('shows plan usage and billing links when billing is enabled', async () => {
  fake.account = ALICE
  serve({ billingEnabled: true })
  render(<App />)

  await userEvent.click(await screen.findByRole('button', { name: 'alice@example.com' }))
  expect(await screen.findByText('Free plan')).toBeInTheDocument()
  expect(screen.getByText('3 / 15 questions')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Plans & billing' })).toHaveAttribute('href', '/billing')
  expect(screen.getByRole('menu').querySelectorAll('a[href="/billing"]')).toHaveLength(1)
})

it('keeps newly created unverified accounts on a non-dismissible verification screen until verified', async () => {
  await new LocalLibrary().save({
    id: 'legacy-1',
    title: 'Legacy chat',
    updatedAt: 1,
    messages: [
      { id: 0, role: 'user', content: 'Legacy chat' },
      { id: 1, role: 'assistant', content: 'Answer.' },
    ],
    history: [],
  })
  const { store } = serve()
  render(<App />)

  const dialog = await openSignInDialog()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create an account' }))
  await userEvent.type(within(dialog).getByLabelText('Email'), 'alice@example.com')
  await userEvent.type(within(dialog).getByLabelText('Password'), 'secret123')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create an account' }))

  const verify = await screen.findByRole('dialog', { name: 'Verify your email' })
  expect(within(verify).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Your question' })).not.toBeInTheDocument()
  expect(fake.verificationsSent).toBe(1)

  await userEvent.click(within(verify).getByRole('button', { name: 'I verified my email' }))
  expect(await within(verify).findByRole('status')).toHaveTextContent('not verified yet')

  await userEvent.click(within(verify).getByRole('button', { name: 'Resend verification email' }))
  expect(await within(verify).findByRole('status')).toHaveTextContent(
    'A new verification link was sent to alice@example.com.',
  )
  expect(fake.verificationsSent).toBe(2)

  act(() => fake.set(ALICE))

  expect(await within(sidebar()).findByRole('button', { name: 'Legacy chat' })).toBeInTheDocument()
  await waitFor(() => expect([...(store.get('alice')?.values() ?? [])].map((chat) => chat.title)).toEqual(['Legacy chat']))
  expect(await new LocalLibrary().list()).toEqual([])
})

it('lets an unverified account delete itself from the verification screen', async () => {
  fake.account = { uid: 'alice', email: 'alice@example.com', name: null, verified: false, anonymous: false }
  const { requests } = serve()
  render(<App />)

  const verify = await screen.findByRole('dialog', { name: 'Verify your email' })
  await userEvent.click(within(verify).getByRole('button', { name: 'Delete account…' }))
  expect(await screen.findByRole('dialog', { name: 'Delete your account?' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(await screen.findByRole('dialog', { name: 'Verify your email' })).toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Verify your email' })).getByRole('button', { name: 'Delete account…' }))
  const confirmAgain = await screen.findByRole('dialog', { name: 'Delete your account?' })
  await userEvent.click(within(confirmAgain).getByRole('button', { name: 'Delete account' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Your account and its chats were deleted.')
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(requests).toContain('DELETE /api/account')
})

it('rates answers without Irrelevant sources and clears comment when rating flips', async () => {
  fake.account = ALICE
  const { feedback } = serve({ chat: [() => answerStream('Thin answer.', [], 'Thin?')] })
  render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Thin?{Enter}')
  await screen.findByText('Thin answer.')
  const answer = screen.getByRole('group', { name: 'Rate this answer' })

  await userEvent.click(within(answer).getByRole('button', { name: 'Not helpful' }))
  const comment = screen.getByRole('textbox', { name: 'Comment' })
  expect(comment).toHaveFocus()
  expect(screen.queryByRole('button', { name: 'Irrelevant sources' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Wrong remedy' }))
  await userEvent.click(screen.getByRole('button', { name: 'Unclear' }))
  await userEvent.click(screen.getByRole('button', { name: 'Unclear' }))
  await userEvent.type(comment, '  Wrong keynote.{Enter}')

  await waitFor(() =>
    expect([...feedback.values()][0]).toMatchObject({
      rating: 'down',
      reasons: ['wrong_remedy'],
      comment: 'Wrong keynote.',
    }),
  )

  // Flipping to thumbs-up drops both reasons and comment (matching Android Feedback.kt).
  await userEvent.click(within(answer).getByRole('button', { name: 'Helpful' }))
  await waitFor(() =>
    expect([...feedback.values()][0]).toMatchObject({
      rating: 'up',
      reasons: [],
      comment: null,
    }),
  )
})

it('fails closed when /api/config fails instead of entering guest mode', async () => {
  let calls = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input)
    if (path === '/api/config') {
      calls++
      if (calls === 1) return json({ detail: 'unavailable' }, 500)
      return json({
        auth: { apiKey: 'key', authDomain: 'x.firebaseapp.com', projectId: 'x' },
        minAndroidVersionCode: 0,
        billingEnabled: false,
      })
    }
    return json({ detail: 'Not Found' }, 404)
  })
  render(<App />)

  const errorDialog = await screen.findByRole('dialog', { name: 'Could not connect' })
  expect(within(errorDialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Your question' })).not.toBeInTheDocument()

  await userEvent.click(within(errorDialog).getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Your question' })).toBeInTheDocument()
})

it('keeps the latest rating queued when an earlier rating fails', async () => {
  fake.account = ALICE
  const { feedback } = serve({ chat: [() => answerStream('Answer.')] })
  let rejectFirst!: (error: Error) => void
  const first = new Promise<void>((_, reject) => { rejectFirst = reject })
  const rate = vi.spyOn(AccountLibrary.prototype, 'rate').mockReturnValueOnce(first)
  render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Question?{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Helpful' }))
  const down = screen.getByRole('button', { name: 'Not helpful' })
  await userEvent.click(down)
  expect(down).toHaveAttribute('aria-pressed', 'true')
  expect(rate).toHaveBeenCalledTimes(1)
  await act(async () => rejectFirst(new Error('Temporary error')))
  await waitFor(() => expect([...feedback.values()][0]?.rating).toBe('down'))
  expect(down).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText(/feedback could not be saved/)).not.toBeInTheDocument()
})

it('undoes a rating that could not be saved', async () => {
  fake.account = ALICE
  const server = serve({ chat: [() => answerStream('Answer.', [], 'Question?')] })
  server.feedbackFails = true
  render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Question?{Enter}')
  await screen.findByText('Answer.')

  const helpful = within(screen.getByRole('group', { name: 'Rate this answer' })).getByRole('button', { name: 'Helpful' })
  await userEvent.click(helpful)

  expect(await screen.findByText('Your feedback could not be saved. Ratings are down.')).toBeInTheDocument()
  expect(helpful).toHaveAttribute('aria-pressed', 'false')
})

it.each([null, { ...ALICE, uid: 'bob', email: 'bob@example.com' }])(
  'clears private drafts when another tab signs out or changes accounts (%j)',
  async (next) => {
    fake.account = ALICE
    serve()
    render(<App />)
    await screen.findByText('alice@example.com')
    const question = () => screen.getByRole('textbox', { name: 'Your question' })
    await userEvent.type(question(), 'Unsent private draft')
    await act(async () => fake.set({ ...ALICE }))
    expect(question()).toHaveValue('Unsent private draft')
    await act(async () => fake.set(next))
    expect(question()).toHaveValue('')
  },
)

it('signs out back to the signed-out homepage without leaving private chats visible', async () => {
  fake.account = ALICE
  serve({ chat: [() => answerStream('Private answer.')] })
  render(<App />)
  await screen.findByText('alice@example.com')
  await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Private?{Enter}')
  await screen.findByText('Private answer.')

  await userEvent.click(screen.getByRole('button', { name: 'alice@example.com' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }))

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.queryByText('Private answer.')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Private?' })).not.toBeInTheDocument()
  expect(within(screen.getByRole('navigation', { name: 'Chats' })).getByText('Your chats will appear here.')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('')
})

it('does not leak an unsaved guest pending answer into a newly signed-in account', async () => {
  localStorage.setItem('HomoeoLM.openChat', 'guest-pending')
  localStorage.setItem(
    'HomoeoLM.pending.v1',
    JSON.stringify({
      id: 'guest-pending',
      title: 'Unsaved guest question',
      updatedAt: 100,
      messages: [
        { id: 0, role: 'user', content: 'Unsaved guest question' },
        { id: 1, role: 'assistant', content: '', status: 'streaming' },
      ],
      history: [],
    }),
  )
  const { requests } = serve()
  render(<App />)

  const dialog = await openSignInDialog()
  await userEvent.type(within(dialog).getByLabelText('Email'), 'alice@example.com')
  await userEvent.type(within(dialog).getByLabelText('Password'), 'secret123')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByRole('button', { name: 'alice@example.com' })).toBeInTheDocument()
  expect(requests).not.toContain('GET /api/chats/guest-pending')
  expect(localStorage.getItem('HomoeoLM.openChat')).toBeNull()
  expect(localStorage.getItem('HomoeoLM.pending.v1')).toBeNull()
})

it('deletes the account after confirmation with subscription warning', async () => {
  fake.account = ALICE
  const { requests } = serve({ billingEnabled: true })
  render(<App />)
  await screen.findByText('alice@example.com')

  await userEvent.click(screen.getByRole('button', { name: 'alice@example.com' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Delete account…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' })
  expect(within(dialog).getByText(/active subscription/i)).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Your account and its chats were deleted.')
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(requests).toContain('DELETE /api/account')
})

it('links legal pages and shows version in the account menu without Android link', async () => {
  fake.account = ALICE
  serve()
  render(<App />)

  await userEvent.click(await screen.findByRole('button', { name: 'alice@example.com' }))
  const menu = screen.getByRole('menu', { name: 'Account' })
  expect(menu).not.toHaveAttribute('aria-labelledby')
  expect(screen.queryByRole('menuitem', { name: 'Get the Android app' })).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Terms of Use' })).toHaveAttribute('href', '/terms')
  expect(screen.getByRole('menuitem', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
  expect(within(menu).getByText(`v${version}`)).toBeInTheDocument()
})

it('explains a failed sign-in and offers a password reset', async () => {
  fake.failWith = { code: 'auth/invalid-credential' }
  serve()
  render(<App />)

  const dialog = await openSignInDialog()
  await userEvent.type(within(dialog).getByLabelText('Email'), 'alice@example.com')
  await userEvent.type(within(dialog).getByLabelText('Password'), 'wrong')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }))

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('The email or password is incorrect.')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Forgot password?' }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Send reset link' }))
  expect(await within(dialog).findByRole('status')).toHaveTextContent('a reset link is on its way')
})

it('keeps chats on this device when the server has no accounts', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input)
    if (path === '/api/warmup') return json({ status: 'ok', warmed: false })
    if (path === '/api/config') return json({ auth: null, minAndroidVersionCode: 0, billingEnabled: false })
    return json({ books: [] })
  })
  render(<App />)

  const nav = await screen.findByRole('navigation', { name: 'Chats' })
  expect(await within(nav).findByText('Your chats will appear here.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Guest' }))
  expect(screen.getByRole('menuitem', { name: 'Privacy Policy' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: 'Sign in to sync chats' })).not.toBeInTheDocument()
})

it('restores saved feedback ratings when undoing a deleted chat', async () => {
  fake.account = ALICE
  const { store, feedback } = serve()
  store.set(
    'alice',
    new Map([
      [
        'rated-1',
        {
          title: 'Bryonia keynotes',
          updatedAt: Date.now(),
          messages: [
            { id: 0, role: 'user', content: 'Bryonia keynotes' },
            { id: 1, role: 'assistant', content: 'Worse from motion.' },
          ],
          history: [],
        },
      ],
    ]),
  )
  feedback.set('alice/rated-1-1', {
    question: 'Bryonia keynotes',
    answer: 'Worse from motion.',
    rating: 'down',
    sources: [],
    reasons: ['missing_information'],
    comment: 'Add Kent citation',
  })

  render(<App />)
  const delBtn = await screen.findByRole('button', { name: 'Delete “Bryonia keynotes”' })
  await userEvent.click(delBtn)

  const toast = await screen.findByRole('alert')
  expect(toast).toHaveTextContent('Chat deleted')
  expect(feedback.has('alice/rated-1-1')).toBe(false)

  await userEvent.click(within(toast).getByRole('button', { name: 'Undo' }))
  await screen.findByRole('button', { name: 'Bryonia keynotes' })
  expect(feedback.get('alice/rated-1-1')).toEqual({
    question: 'Bryonia keynotes',
    answer: 'Worse from motion.',
    rating: 'down',
    sources: [],
    reasons: ['missing_information'],
    comment: 'Add Kent citation',
  })
})
