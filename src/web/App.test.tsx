import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App.tsx'
import { MAX_SAVED_MESSAGES } from './contracts.ts'
import { salutationAt } from './greetings.ts'
import { LocalLibrary, openChat, pendingAnswer } from './library.ts'
import { NOTICE_KEY } from './PractitionerNotice.tsx'
import { answerStream, eventStream, json, pending, sse } from './test/fakes.ts'

type Route = (init: RequestInit | undefined) => Response | Promise<Response>

/** Answer requests by path; `/api/chat` takes one handler per question, in order. */
function serve({ chat = [] as Route[] }: { chat?: Route[] } = {}) {
  const asked: unknown[] = []
  let warmups = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input)
    if (path === '/api/warmup') {
      warmups++
      return json({ status: 'ok', warmed: true })
    }
    if (path === '/api/books') return json({ books: [] })
    if (path === '/api/config') return json({ auth: null, minAndroidVersionCode: 0, billingEnabled: false })
    if (path === '/api/chat') {
      asked.push(JSON.parse(init?.body as string))
      const next = chat.shift()
      if (!next) throw new Error('unexpected question')
      return next(init)
    }
    return json({ detail: 'Not Found' }, 404)
  })
  return { asked, warmups: () => warmups }
}

async function ask(question: string) {
  await userEvent.type(await screen.findByRole('textbox', { name: 'Your question' }), `${question}{Enter}`)
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  // Past the practitioner notice, which has its own tests.
  localStorage.setItem(NOTICE_KEY, 'seen')
})

describe('asking', () => {
  it('warms up on composer focus, shows HomoeoLM-1 subtitle, streams answers, and sends Fast/Deep mode', async () => {
    const { asked, warmups } = serve({
      chat: [
        () => answerStream('Fast answer about Pulsatilla.', [], 'First?'),
        () => answerStream('Deep answer.', []),
      ],
    })
    render(<App />)

    expect(await screen.findByText('HomoeoLM-1')).toBeInTheDocument()
    expect(await screen.findByText('Your chats will appear here.')).toBeInTheDocument()
    expect(warmups()).toBe(0)

    const composer = screen.getByRole('textbox', { name: 'Your question' })
    composer.blur()
    composer.focus()
    await waitFor(() => expect(warmups()).toBe(1))

    await ask('First?')
    expect(await screen.findByText('Fast answer about Pulsatilla.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Deep' }))
    expect(screen.getByRole('radio', { name: 'Deep' })).toHaveAttribute('aria-checked', 'true')
    expect(localStorage.getItem('HomoeoLM.mode')).toBe('deep')

    await ask('Second?')
    expect(await screen.findByText('Deep answer.')).toBeInTheDocument()

    expect(asked).toEqual([
      { message: 'First?', history: [] },
      {
        message: 'Second?',
        mode: 'deep',
        history: [
          { role: 'user', content: 'First?' },
          { role: 'assistant', content: 'Fast answer about Pulsatilla.' },
        ],
      },
    ])
  })

  it('greets an empty chat for the time of day', async () => {
    serve()
    render(<App />)

    const hour = new Date().getHours()
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(salutationAt(hour))
  })

  it('shows a failure and asks again on request', async () => {
    serve({
      chat: [() => json({ detail: 'Too many questions in a short time.' }, 429), () => answerStream('Recovered.')],
    })
    render(<App />)

    await ask('Hello?')
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many questions in a short time.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Recovered.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { name: 'Hello?' })).toHaveLength(1)
  })

  it('keeps a malformed completion retryable and releases the composer', async () => {
    serve({
      chat: [
        () => new Response(eventStream([sse('text', { text: 'Part' }), sse('done', { answer: 'Part' })])),
        () => answerStream('Complete.'),
      ],
    })
    render(<App />)
    await ask('Retry this?')
    expect(await screen.findByRole('alert')).toHaveTextContent('stopped before it finished')
    expect(screen.queryByRole('button', { name: 'Stop answering' })).not.toBeInTheDocument()
    expect(pendingAnswer.get()?.messages.at(-1)?.status).toBe('error')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Complete.')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { name: 'Retry this?' })).toHaveLength(1)
  })

  it('keeps the draft and spends no question when another exchange would exceed the save limit', async () => {
    const { asked } = serve({ chat: [() => answerStream('Answer.')] })
    const messages = Array.from({ length: MAX_SAVED_MESSAGES }, (_, id) => ({
      id, role: id % 2 ? 'assistant' as const : 'user' as const, content: `Item ${id}`,
      ...(id % 2 ? { status: 'stopped' as const } : {}),
    }))
    await new LocalLibrary().save({ id: 'full', title: 'A full chat', updatedAt: 1, messages, history: [] })
    openChat.set('full')
    render(<App />)
    await screen.findByText('Item 0')
    const composer = screen.getByLabelText('Your question')
    fireEvent.change(composer, { target: { value: 'Next question' } })
    await act(async () => { fireEvent.keyDown(composer, { key: 'Enter' }) })
    expect(asked).toEqual([])
    expect(composer).toHaveValue('Next question')
    expect(screen.getByText(/This chat is full/)).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Chats' })).getByRole('button', { name: 'New chat' }))
    const fresh = screen.getByLabelText('Your question')
    expect(fresh).toHaveValue('Next question')
    fireEvent.keyDown(fresh, { key: 'Enter' })
    expect(await screen.findByText('Answer.')).toBeInTheDocument()
    expect(asked).toEqual([{ message: 'Next question', history: [] }])
  })

  it('respects a reader scrolling up while the first answer is streaming', async () => {
    let finish!: (response: Response) => void
    serve({ chat: [() => new Promise<Response>((resolve) => { finish = resolve }), () => answerStream('Next.')] })
    const { container } = render(<App />)
    await ask('Long?')
    await screen.findByRole('button', { name: 'Stop answering' })
    const scroller = container.querySelector<HTMLDivElement>('.scroller')!
    Object.defineProperties(scroller, { scrollHeight: { value: 1200 }, clientHeight: { value: 400 } })
    scroller.scrollTop = 125
    scroller.dispatchEvent(new Event('scroll'))
    await act(async () => finish(answerStream('End.')))
    await screen.findByText('End.')
    expect(scroller.scrollTop).toBe(125)
    await ask('More?')
    await screen.findByText('Next.')
    expect(scroller.scrollTop).toBe(1200)
  })

  it('stops an answer in progress and saves stopped state', async () => {
    serve({ chat: [(init) => pending(init?.signal)] })
    render(<App />)

    await ask('Slow?')
    expect(await screen.findByText('Thinking…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Stop answering' }))

    expect(screen.getByText('Stopped.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send question' })).toBeDisabled())
    expect(within(screen.getByRole('navigation', { name: 'Chats' })).getByRole('button', { name: 'Slow?' })).toBeInTheDocument()
  })
})

describe('compacting', () => {
  it('sends the summary the server condensed a chat into with the next question', async () => {
    const kept = [
      { role: 'user' as const, content: 'Second?' },
      { role: 'assistant' as const, content: 'Second answer.' },
    ]
    const summary = 'The user first asked about Nux vomica.'
    const { asked } = serve({
      chat: [() => answerStream('Second answer.', [], 'Second?', kept, summary), () => answerStream('Third answer.')],
    })
    render(<App />)

    await ask('Second?')
    await screen.findByText('Second answer.')
    await ask('Third?')

    await screen.findByText('Third answer.')
    expect(asked[1]).toEqual({ message: 'Third?', history: kept, summary })
  })
})

describe('saved chats', () => {
  it('clears the filter when deleting a result hides the sidebar search', async () => {
    const local = new LocalLibrary()
    for (let i = 0; i < 6; i++) {
      const title = `Topic ${i}`
      await local.save({ id: title, title, updatedAt: i, messages: [{ id: 0, role: 'user', content: title }], history: [] })
    }
    serve()
    render(<App />)
    await userEvent.type(await screen.findByRole('searchbox'), 'Topic 2')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Delete “Topic 2”' }))
    await screen.findByText('Chat deleted')
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('searchbox')).toHaveValue('')
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
  })

  it.each(['another chat', 'New chat', 'a question', 'New chat during reload'])(
    'ignores a slow open after choosing %s',
    async (choice) => {
      const local = new LocalLibrary()
      for (const title of ['Slow', 'Other']) {
        await local.save({ id: title, title, updatedAt: 1, messages: [{ id: 0, role: 'user', content: title }], history: [] })
      }
      const slow = await local.open('Slow')
      let finish!: () => void
      const delayed = new Promise<typeof slow>((resolve) => { finish = () => resolve(slow) })
      const open = vi.spyOn(LocalLibrary.prototype, 'open').mockReturnValueOnce(delayed)
      const reloading = choice === 'New chat during reload'
      if (reloading) openChat.set('Slow')
      serve({ chat: [() => answerStream('Fresh answer.')] })
      render(<App />)
      const first = await screen.findByRole('button', { name: 'Slow' })
      if (!reloading) await userEvent.click(first)
      expect(open).toHaveBeenCalledWith('Slow')

      if (choice === 'a question') {
        await ask('Fresh?')
        await screen.findByText('Fresh answer.')
      } else {
        const name = choice === 'another chat' ? 'Other' : 'New chat'
        await userEvent.click(screen.getByRole('button', { name }))
      }
      await act(async () => finish())
      expect(screen.queryByRole('heading', { name: 'Slow' })).not.toBeInTheDocument()
      if (choice === 'another chat') expect(screen.getByRole('heading', { name: 'Other' })).toBeInTheDocument()
      if (choice === 'a question') expect(screen.getByText('Fresh answer.')).toBeInTheDocument()
    },
  )

  it('lists an answered chat, preserves draft across switches, reopens after reload', async () => {
    serve({ chat: [() => answerStream('Keynotes.')] })
    const { unmount } = render(<App />)

    await ask('Pulsatilla keynotes?')
    await screen.findByText('Keynotes.')
    const chats = screen.getByRole('navigation', { name: 'Chats' })
    expect(within(chats).getByRole('button', { name: 'Pulsatilla keynotes?' })).toHaveAttribute('aria-current', 'page')

    // Reload before starting a new chat so openChat restores the conversation.
    unmount()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Pulsatilla keynotes?' })).toBeInTheDocument()
    expect(screen.getByText('Keynotes.')).toBeInTheDocument()

    // Draft survives switching to New chat and back.
    const sidebar = screen.getByRole('navigation', { name: 'Chats' })
    await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Draft note')
    await userEvent.click(within(sidebar).getByRole('button', { name: 'New chat' }))
    expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('Draft note')
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()

    // Reopen and verify the brand name starts a new chat too.
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Pulsatilla keynotes?' }))
    expect(await screen.findByRole('heading', { name: 'Pulsatilla keynotes?' })).toBeInTheDocument()
    await userEvent.click(within(sidebar).getByRole('button', { name: 'HomoeoLM' }))
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  it('deletes a chat immediately and restores it with Undo', async () => {
    serve({ chat: [() => answerStream('Answer.')] })
    render(<App />)
    await ask('Delete me?')
    await screen.findByText('Answer.')

    await userEvent.click(screen.getByRole('button', { name: 'Delete “Delete me?”' }))
    expect(await screen.findByText('Chat deleted')).toBeInTheDocument()
    expect(await screen.findByText('Your chats will appear here.')).toBeInTheDocument()
    expect(localStorage.getItem('HomoeoLM.library.v1')).toBe('[]')

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('heading', { name: 'Delete me?' })).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Chats' })).getByRole('button', { name: 'Delete me?' })).toBeInTheDocument()
  })

  it('keeps a deleted chat gone when its follow-up was still streaming', async () => {
    serve({ chat: [() => answerStream('Saved answer.'), (init) => pending(init?.signal)] })
    render(<App />)
    await ask('First?')
    await screen.findByText('Saved answer.')
    await ask('Follow-up?')
    await screen.findByRole('button', { name: 'Stop answering' })

    await userEvent.click(screen.getByRole('button', { name: 'Delete “First?”' }))
    expect(await screen.findByText('Chat deleted')).toBeInTheDocument()
    expect(localStorage.getItem('HomoeoLM.library.v1')).toBe('[]')
    expect(pendingAnswer.get()).toBeNull()
    expect(screen.getByText('Your chats will appear here.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Saved answer.')).toBeInTheDocument()
    expect(screen.getByText('Stopped.')).toBeInTheDocument()
  })

  it('recovers an interrupted pending answer as a retryable error on reload', async () => {
    localStorage.setItem('HomoeoLM.openChat', 'pending-chat')
    pendingAnswer.save({
      id: 'pending-chat',
      title: 'Interrupted?',
      updatedAt: 50,
      messages: [
        { id: 0, role: 'user', content: 'Interrupted?' },
        { id: 1, role: 'assistant', content: '', status: 'streaming', progress: 'Grounding query…' },
      ],
      history: [],
    })
    serve({ chat: [() => answerStream('Recovered after reload.')] })
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Interrupted?' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('stopped before it finished')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Recovered after reload.')).toBeInTheDocument()
  })
})
