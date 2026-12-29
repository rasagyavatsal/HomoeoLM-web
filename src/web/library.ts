/** Where saved chats live: this browser's storage, or the signed-in account. */

import type {
  AnswerRatings,
  ChatList,
  ChatMode,
  ChatRatings,
  ChatSummary,
  ChatTurn,
  Feedback,
  SavedChat,
  SavedConversation,
  SavedMessage,
} from './contracts.ts'
import { ApiError, INTERRUPTED_DETAIL, ShownError, apiUrl, failure } from './api.ts'
import { type Conversation, type Message, savedMessages, titleFrom } from './conversation.ts'
import { readStorage, writeStorage } from '../lib/storage.ts'

export interface ChatLibrary {
  /** Saved chats, newest first. */
  list(): Promise<ChatSummary[]>
  open(id: string): Promise<Conversation | null>
  save(conversation: Conversation): Promise<ChatSummary>
  remove(id: string): Promise<void>
}

export interface RatingClient {
  rate(id: string, feedback: Feedback): Promise<void>
  ratings(chatId: string): Promise<Record<number, AnswerRatings>>
}

export const MAX_LOCAL_CHATS = 50
const LIBRARY_KEY = 'HomoeoLM.library.v1'
const OPEN_CHAT_KEY = 'HomoeoLM.openChat'
const PENDING_KEY = 'HomoeoLM.pending.v1'
const MODE_KEY = 'HomoeoLM.mode'

interface StoredChat extends ChatSummary {
  messages: SavedMessage[]
  history: ChatTurn[]
  summary?: string
}

interface StoredPendingChat extends ChatSummary {
  ownerId?: string
  messages: Message[]
  history: ChatTurn[]
  summary?: string
}

export function summarize({ id, title, updatedAt }: Conversation): ChatSummary {
  return { id, title, updatedAt }
}

/** Chats kept in this browser's local storage, at most `MAX_LOCAL_CHATS` of them. */
export class LocalLibrary implements ChatLibrary {
  readonly #storage: Storage | undefined

  constructor(storage: Storage | undefined = safeStorage('localStorage')) {
    this.#storage = storage
  }

  /** Every stored chat, newest first; unreadable entries are skipped. */
  all(): StoredChat[] {
    let parsed: unknown
    try {
      parsed = JSON.parse(readStorage(this.#storage, LIBRARY_KEY) ?? '[]')
    } catch {
      return []
    }
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isStoredChat).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async list(): Promise<ChatSummary[]> {
    return this.all().map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
  }

  async open(id: string): Promise<Conversation | null> {
    const chat = this.all().find((stored) => stored.id === id)
    if (!chat) return null
    const { title, updatedAt, messages, history, summary } = chat
    return { id, title, updatedAt, messages, history, ...(summary !== undefined ? { summary } : {}) }
  }

  async save(conversation: Conversation): Promise<ChatSummary> {
    const chat: StoredChat = {
      ...summarize(conversation),
      messages: savedMessages(conversation.messages),
      history: conversation.history,
      ...(conversation.summary !== undefined ? { summary: conversation.summary } : {}),
    }
    this.#write([chat, ...this.all().filter((stored) => stored.id !== chat.id)].slice(0, MAX_LOCAL_CHATS))
    return summarize(conversation)
  }

  async remove(id: string): Promise<void> {
    this.#write(this.all().filter((stored) => stored.id !== id))
  }

  /** Forget every chat, such as after moving them into an account. */
  clear(): void {
    writeStorage(this.#storage, LIBRARY_KEY, null)
  }

  /** Store the chats, dropping the oldest until they fit the browser's quota. */
  #write(chats: StoredChat[]): void {
    if (!this.#storage) throw new ShownError('This browser does not allow saving chats.')
    for (let kept = chats; ; kept = kept.slice(0, -1)) {
      try {
        this.#storage.setItem(LIBRARY_KEY, JSON.stringify(kept))
        return
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError' || !kept.length) throw error
        // A failed write leaves the old library intact. Never replace it with an empty list.
        if (kept.length === 1) throw new ShownError('This chat is too long to save in this browser.')
      }
    }
  }
}

/**
 * Chats and ratings saved to Firebase through the API. When `hasSession` is false (a guest who has not
 * saved or rated anything yet), reads stay empty and the first write calls `ensureSession` to start an
 * anonymous Firebase session.
 */
export class AccountLibrary implements ChatLibrary, RatingClient {
  readonly #chatRequests = new Map<string, Promise<Response>>()
  readonly #token: () => Promise<string>
  readonly #hasSession: () => boolean
  readonly #ensureSession: () => Promise<void>

  constructor(
    token: () => Promise<string>,
    {
      hasSession = () => true,
      ensureSession = async () => {},
    }: { hasSession?: () => boolean; ensureSession?: () => Promise<void> } = {},
  ) {
    this.#token = token
    this.#hasSession = hasSession
    this.#ensureSession = ensureSession
  }

  async #request(path: string, init: RequestInit = {}, createIfMissing = false): Promise<Response> {
    if (createIfMissing && !this.#hasSession()) await this.#ensureSession()
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${await this.#token()}`)
    const response = await fetch(apiUrl(path), { ...init, headers })
    if (!response.ok) throw await failure(response)
    return response
  }

  // Each PUT replaces a whole chat. A late save must not undo a follow-up or a deletion.
  async #chatRequest(id: string, init: RequestInit = {}): Promise<Response> {
    const send = () => this.#request(`/api/chats/${encodeURIComponent(id)}`, init, init.method === 'PUT')
    const previous = this.#chatRequests.get(id)
    const request = previous ? previous.then(send, send) : send()
    this.#chatRequests.set(id, request)
    try {
      return await request
    } finally {
      if (this.#chatRequests.get(id) === request) this.#chatRequests.delete(id)
    }
  }

  async list(): Promise<ChatSummary[]> {
    if (!this.#hasSession()) return []
    return ((await (await this.#request('/api/chats')).json()) as ChatList).chats
  }

  async open(id: string): Promise<Conversation | null> {
    if (!this.#hasSession()) return null
    let chat: SavedConversation
    try {
      chat = (await (await this.#chatRequest(id)).json()) as SavedConversation
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null
      throw error
    }
    const title = chat.messages.find((message) => message.role === 'user')?.content ?? ''
    return {
      id,
      title: titleFrom(title),
      updatedAt: typeof chat.updatedAt === 'number' ? chat.updatedAt : 0,
      messages: chat.messages,
      history: chat.history,
      ...(chat.summary !== undefined ? { summary: chat.summary } : {}),
    }
  }

  async save(conversation: Conversation): Promise<ChatSummary> {
    const chat: SavedChat = {
      title: conversation.title,
      updatedAt: conversation.updatedAt,
      messages: savedMessages(conversation.messages),
      history: conversation.history,
      ...(conversation.summary !== undefined ? { summary: conversation.summary } : {}),
    }
    const response = await this.#chatRequest(conversation.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(chat),
    })
    return (await response.json()) as ChatSummary
  }

  async remove(id: string): Promise<void> {
    if (!this.#hasSession()) return
    await this.#chatRequest(id, { method: 'DELETE' })
  }

  /** Save the ratings of one answer, replacing any sent for it before. */
  async rate(id: string, feedback: Feedback): Promise<void> {
    await this.#request(
      `/api/feedback/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feedback),
      },
      true,
    )
  }

  /** The ratings saved for a chat's answers, by message id. */
  async ratings(chatId: string): Promise<Record<number, AnswerRatings>> {
    if (!this.#hasSession()) return {}
    return ((await (await this.#request(`/api/chats/${encodeURIComponent(chatId)}/feedback`)).json()) as ChatRatings).ratings
  }

  /** Move an anonymous guest session's chats and ratings into this signed-in account. */
  async merge(fromToken: string): Promise<void> {
    await this.#request('/api/account/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromToken }),
    })
  }

  /** Delete every chat and then the account itself. */
  async deleteAccount(): Promise<void> {
    await this.#request('/api/account', { method: 'DELETE' })
  }
}

/**
 * Library used while an email sign-up is unverified: reads include guest chats already linked to
 * the account on the server, while new saves stay in this browser until the email is verified.
 */
export class UnverifiedLibrary implements ChatLibrary {
  readonly #local: ChatLibrary
  readonly #remote: ChatLibrary

  constructor(local: ChatLibrary, remote: ChatLibrary) {
    this.#local = local
    this.#remote = remote
  }

  async list(): Promise<ChatSummary[]> {
    const device = await this.#local.list()
    let account: ChatSummary[] = []
    try {
      account = await this.#remote.list()
    } catch {
      account = []
    }
    const seen = new Set<string>()
    return [...device, ...account]
      .filter((chat) => (seen.has(chat.id) ? false : (seen.add(chat.id), true)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async open(id: string): Promise<Conversation | null> {
    const localChat = await this.#local.open(id)
    if (localChat) return localChat
    try {
      return await this.#remote.open(id)
    } catch {
      return null
    }
  }

  save(conversation: Conversation): Promise<ChatSummary> {
    return this.#local.save(conversation)
  }

  async remove(id: string): Promise<void> {
    const onDevice = (await this.#local.open(id)) !== null
    if (onDevice) await this.#local.remove(id)
    try {
      await this.#remote.remove(id)
    } catch (error) {
      if (!onDevice) throw error
    }
  }
}

export function isRatingClient(library: ChatLibrary | null): library is ChatLibrary & RatingClient {
  return library instanceof AccountLibrary
}

/**
 * Move the chats saved in this browser into the account, removing each from the browser once
 * it is saved. Resolves with how many could not be moved; they stay in the browser.
 */
export async function moveIntoAccount(local: LocalLibrary, account: ChatLibrary): Promise<number> {
  let failed = 0
  for (const chat of local.all()) {
    try {
      await account.save(chat)
      await local.remove(chat.id)
    } catch {
      failed++
    }
  }
  return failed
}

function isStoredChat(value: unknown): value is StoredChat {
  if (typeof value !== 'object' || value === null) return false
  const chat = value as Partial<StoredChat>
  return (
    typeof chat.id === 'string' &&
    typeof chat.title === 'string' &&
    typeof chat.updatedAt === 'number' &&
    Array.isArray(chat.messages) &&
    Array.isArray(chat.history)
  )
}

/** The chat this browser last had open, so reloading or reopening returns to it. */
export const openChat = {
  get(): string | null {
    return readStorage(safeStorage('localStorage'), OPEN_CHAT_KEY)
  },
  set(id: string | null): void {
    const storage = safeStorage('localStorage')
    try {
      writeStorage(storage, OPEN_CHAT_KEY, id)
    } catch {
      // Not remembering the open chat only costs a reload its place.
    }
  },
}

/** Keep the open exchange until the answer and its save both finish. */
export const pendingAnswer = {
  get(ownerId?: string): Conversation | null {
    const raw = readStorage(safeStorage('localStorage'), PENDING_KEY)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isStoredChat(parsed)) return null
      const pending = parsed as StoredPendingChat
      if (pending.ownerId !== ownerId) return null
      const last = pending.messages.at(-1)
      const messages: Message[] =
        last?.status === 'streaming'
          ? [
              ...pending.messages.slice(0, -1),
              { ...last, status: 'error', error: INTERRUPTED_DETAIL, retryable: true, progress: undefined },
            ]
          : pending.messages
      return {
        id: pending.id,
        title: pending.title,
        updatedAt: pending.updatedAt,
        messages,
        history: pending.history,
        ...(pending.summary !== undefined ? { summary: pending.summary } : {}),
      }
    } catch {
      return null
    }
  },
  save(conversation: Conversation, ownerId?: string): (() => void) | undefined {
    if (!conversation.messages.length) return
    const storage = safeStorage('localStorage')
    try {
      const snapshot: StoredPendingChat = {
        ownerId,
        id: conversation.id,
        title: conversation.title,
        updatedAt: conversation.updatedAt > 0 ? conversation.updatedAt : Date.now(),
        messages: conversation.messages.map(({ progress: _, ...rest }) => rest),
        history: conversation.history,
        ...(conversation.summary !== undefined ? { summary: conversation.summary } : {}),
      }
      const raw = JSON.stringify(snapshot)
      writeStorage(storage, PENDING_KEY, raw)
      // A delayed acknowledgement must never clear a newer follow-up in the same chat.
      return () => {
        try {
          if (readStorage(storage, PENDING_KEY) === raw) writeStorage(storage, PENDING_KEY, null)
        } catch {
          // Best effort, as for saving the snapshot.
        }
      }
    } catch {
      // Best-effort pending persistence.
    }
  },
  clear(id?: string | null): void {
    const storage = safeStorage('localStorage')
    if (!storage) return
    try {
      if (id) {
        const current = JSON.parse(readStorage(storage, PENDING_KEY) ?? 'null')
        if (current && current.id !== id) return
      }
      writeStorage(storage, PENDING_KEY, null)
    } catch {
      // Ignore storage failures.
    }
  },
}

/** The selected HomoeoLM-1 answer mode (`fast` or `deep`). */
export const answerMode = {
  get(): ChatMode {
    return readStorage(safeStorage('localStorage'), MODE_KEY) === 'deep' ? 'deep' : 'fast'
  },
  set(mode: ChatMode): void {
    const storage = safeStorage('localStorage')
    try {
      writeStorage(storage, MODE_KEY, mode === 'fast' ? null : mode)
    } catch {
      // Ignore storage failures.
    }
  },
}

// Reading `localStorage` throws when the browser blocks site data.
function safeStorage(name: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    return window[name]
  } catch {
    return undefined
  }
}
