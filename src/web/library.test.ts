import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Conversation } from './conversation.ts'
import {
  AccountLibrary,
  LocalLibrary,
  MAX_LOCAL_CHATS,
  UnverifiedLibrary,
  answerMode,
  openChat,
  pendingAnswer,
} from './library.ts'
import { groupByAge } from './Sidebar.tsx'
import { json } from './test/fakes.ts'

function conversation(id: string, updatedAt: number): Conversation {
  return {
    id,
    title: `Chat ${id}`,
    updatedAt,
    messages: [
      { id: 0, role: 'user', content: 'Q?' },
      { id: 1, role: 'assistant', content: 'A.' },
    ],
    history: [
      { role: 'user', content: 'Q?' },
      { role: 'assistant', content: 'A.' },
    ],
  }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe('LocalLibrary', () => {
  it('saves, lists newest first, reopens and removes chats', async () => {
    const library = new LocalLibrary()
    await library.save(conversation('a', 1))
    await library.save(conversation('b', 3))
    await library.save({ ...conversation('a', 5), title: 'Renamed' })

    expect(await library.list()).toEqual([
      { id: 'a', title: 'Renamed', updatedAt: 5 },
      { id: 'b', title: 'Chat b', updatedAt: 3 },
    ])
    expect(await library.open('b')).toEqual(conversation('b', 3))

    await library.remove('a')
    expect((await library.list()).map((chat) => chat.id)).toEqual(['b'])
    expect(await library.open('a')).toBeNull()
  })

  it(`keeps only the newest ${MAX_LOCAL_CHATS} chats`, async () => {
    const library = new LocalLibrary()
    for (let index = 0; index <= MAX_LOCAL_CHATS; index++) await library.save(conversation(String(index), index))

    const ids = (await library.list()).map((chat) => chat.id)
    expect(ids).toHaveLength(MAX_LOCAL_CHATS)
    expect(ids).not.toContain('0')
  })

  it('ignores unreadable storage', async () => {
    localStorage.setItem('HomoeoLM.library.v1', '{nope')
    expect(await new LocalLibrary().list()).toEqual([])

    localStorage.setItem('HomoeoLM.library.v1', JSON.stringify([{ id: 1 }, { ...conversation('ok', 1) }]))
    expect((await new LocalLibrary().list()).map((chat) => chat.id)).toEqual(['ok'])
  })

  it('drops the oldest chats when storage is full', async () => {
    const library = new LocalLibrary()
    await library.save(conversation('old', 1))
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (JSON.parse(value).length > 1) throw new DOMException('Full', 'QuotaExceededError')
      setItem.call(this, key, value)
    })

    await library.save(conversation('new', 2))

    expect((await library.list()).map((chat) => chat.id)).toEqual(['new'])
  })

  it('preserves existing conversations when even the new chat alone exceeds the quota', async () => {
    const library = new LocalLibrary()
    await library.save(conversation('old', 1))
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (value.includes('oversized')) throw new DOMException('Full', 'QuotaExceededError')
      setItem.call(this, key, value)
    })

    await expect(library.save(conversation('oversized', 2))).rejects.toThrow('too long')
    expect(await library.open('old')).toEqual(conversation('old', 1))
    await library.remove('old')
    expect(await library.list()).toEqual([])
  })

  it('does not evict chats to retry a write that failed for another reason', async () => {
    const library = new LocalLibrary()
    await library.save(conversation('old', 1))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    await expect(library.save(conversation('new', 2))).rejects.toThrow('Blocked')
    expect(await library.open('old')).toEqual(conversation('old', 1))
  })
})

describe('AccountLibrary', () => {
  it('orders saves, reopens and deletion per chat even when an earlier save stalls', async () => {
    const remote = new AccountLibrary(async () => 'tok')
    let release!: () => void
    const stalled = new Promise<void>((resolve) => { release = resolve })
    const requests: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const id = String(input).split('/').at(-1)!
      const method = init?.method ?? 'GET'
      requests.push(`${method} ${id}`)
      if (requests.length === 1) await stalled
      if (method === 'DELETE') return new Response(null, { status: 204 })
      return json(conversation(id, 2))
    })

    const first = remote.save(conversation('a', 1))
    const second = remote.save(conversation('a', 2))
    const reopen = remote.open('a')
    const remove = remote.remove('a')
    await remote.save(conversation('b', 3))
    expect(requests).toEqual(['PUT a', 'PUT b'])
    release()
    await Promise.all([first, second, reopen, remove])
    expect(requests).toEqual(['PUT a', 'PUT b', 'PUT a', 'GET a', 'DELETE a'])
  })

  it('lets a later save proceed after a failed save', async () => {
    const remote = new AccountLibrary(async () => 'tok')
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ detail: 'Save failed.' }, 503))
      .mockResolvedValueOnce(json({ id: 'a', title: 'Chat a', updatedAt: 2 }))
    const first = remote.save(conversation('a', 1))
    const second = remote.save(conversation('a', 2))
    await expect(first).rejects.toThrow('Save failed.')
    await expect(second).resolves.toMatchObject({ updatedAt: 2 })
  })

  it('stays empty without a session and starts one on write', async () => {
    let signedIn = false
    const ensureSession = vi.fn(async () => {
      signedIn = true
    })
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ id: 'a', title: 'Chat a', updatedAt: 10 }))
    const remote = new AccountLibrary(async () => 'tok', { hasSession: () => signedIn, ensureSession })

    expect(await remote.list()).toEqual([])
    expect(await remote.open('a')).toBeNull()
    expect(await remote.ratings('a')).toEqual({})
    expect(fetch).not.toHaveBeenCalled()

    await remote.save(conversation('a', 10))
    expect(ensureSession).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('preserves updatedAt and stopped status when opening a saved chat', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({
        updatedAt: 99,
        messages: [
          { id: 0, role: 'user', content: 'Slow?' },
          { id: 1, role: 'assistant', content: 'Part', status: 'stopped' },
        ],
        history: [],
      }),
    )
    const remote = new AccountLibrary(async () => 'tok')
    const opened = await remote.open('s1')
    expect(opened?.updatedAt).toBe(99)
    expect(opened?.messages[1]?.status).toBe('stopped')
  })
})

describe('UnverifiedLibrary', () => {
  it('merges local and remote reads while saving new chats locally', async () => {
    const local = new LocalLibrary()
    await local.save(conversation('local-1', 20))
    const remote = new LocalLibrary({
      ...localStorage,
      length: 0,
      clear() {},
      getItem: () => null,
      key: () => null,
      removeItem() {},
      setItem() {},
    })
    vi.spyOn(remote, 'list').mockResolvedValue([{ id: 'guest-1', title: 'Guest chat', updatedAt: 10 }])
    vi.spyOn(remote, 'open').mockResolvedValue(conversation('guest-1', 10))
    const unverified = new UnverifiedLibrary(local, remote)

    expect((await unverified.list()).map((c) => c.id)).toEqual(['local-1', 'guest-1'])
    expect((await unverified.open('guest-1'))?.id).toBe('guest-1')

    const saved = vi.spyOn(remote, 'save')
    await unverified.save(conversation('local-2', 30))
    expect(saved).not.toHaveBeenCalled()
    expect((await local.list()).map((c) => c.id)).toContain('local-2')
  })
})

it('remembers the chat open in localStorage', () => {
  openChat.set('abc')
  expect(openChat.get()).toBe('abc')
  expect(localStorage.getItem('HomoeoLM.openChat')).toBe('abc')
  openChat.set(null)
  expect(openChat.get()).toBeNull()
})

it('saves pending answers and turns interrupted streaming snapshots into retryable errors', () => {
  pendingAnswer.save({
    id: 'p1',
    title: 'Pending?',
    updatedAt: 0,
    messages: [
      { id: 0, role: 'user', content: 'Pending?' },
      { id: 1, role: 'assistant', content: '', status: 'streaming', progress: 'Grounding…' },
    ],
    history: [],
  })
  const restored = pendingAnswer.get()
  expect(restored?.messages[1]).toMatchObject({
    status: 'error',
    retryable: true,
    error: expect.stringMatching(/stopped before it finished/),
  })
  pendingAnswer.clear('other')
  expect(pendingAnswer.get()).not.toBeNull()
  pendingAnswer.clear('p1')
  expect(pendingAnswer.get()).toBeNull()
})

it('clears only the acknowledged revision for the account that saved it', () => {
  const saved = conversation('same-id', 100)
  const acknowledge = pendingAnswer.save(saved, 'first')
  expect(pendingAnswer.get('first')).toEqual(saved)
  expect(pendingAnswer.get('other')).toBeNull()
  expect(pendingAnswer.get()).toBeNull()
  pendingAnswer.save({
    ...saved,
    messages: [...saved.messages, { id: 2, role: 'user', content: 'More?' },
      { id: 3, role: 'assistant', content: '', status: 'streaming' }],
  }, 'first')
  acknowledge?.()
  expect(pendingAnswer.get('first')?.messages.at(-1)?.status).toBe('error')
  const acknowledgeNext = pendingAnswer.save(conversation('same-id', 101), 'first')
  acknowledgeNext?.()
  expect(pendingAnswer.get('first')).toBeNull()
})

it('remembers the selected answer mode', () => {
  expect(answerMode.get()).toBe('fast')
  answerMode.set('deep')
  expect(answerMode.get()).toBe('deep')
  answerMode.set('fast')
  expect(answerMode.get()).toBe('fast')
  expect(localStorage.getItem('HomoeoLM.mode')).toBeNull()
})

it('groups chats by age', () => {
  const now = new Date(2026, 10, 2, 15)
  const at = (days: number, hour = 9) => new Date(2026, 10, 2 - days, hour).getTime()
  const chats = [at(0), at(1, 23), at(3), at(30)].map((updatedAt, index) => ({ id: String(index), title: '', updatedAt }))

  expect(groupByAge(chats, now).map(({ label, chats: group }) => [label, group.map((chat) => chat.id)])).toEqual([
    ['Today', ['0']],
    ['Yesterday', ['1']],
    ['Previous 7 days', ['2']],
    ['Older', ['3']],
  ])
})
