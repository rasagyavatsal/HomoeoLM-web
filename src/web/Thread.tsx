import { memo, useId, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangleIcon, ChevronDownIcon, RotateCcwIcon } from 'lucide-react'

import { Alert } from '@/components/ui/alert'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { Answer, AnswerActions } from './Answer.tsx'
import { AnswerFeedback } from './AnswerFeedback.tsx'
import type { AnswerRatings, Rating } from './contracts.ts'
import type { Message } from './conversation.ts'
import type { NoteHandler, RateHandler } from './useFeedback.ts'

interface ThreadProps {
  messages: readonly Message[]
  onRetry: () => void
  /** Ratings by message id. */
  ratings?: ReadonlyMap<number, AnswerRatings>
  /** Rates an answer; answers cannot be rated without it. */
  onRate?: RateHandler | undefined
  onNote?: NoteHandler | undefined
  /** Opens the sign-in dialog when a 401/403 error occurs. */
  onSignIn?: (() => void) | undefined
  /** Navigates to `/billing` when a quota limit (402) error occurs. */
  onOpenBilling?: (() => void) | undefined
}

export function Thread({ messages, onRetry, ratings, onRate, onNote, onSignIn, onOpenBilling }: ThreadProps) {
  return (
    <TooltipProvider delayDuration={300}>
      <ol className="flex list-none flex-col pt-8 pb-6" aria-label="Conversation">
        {messages.map((message, index) => {
          if (message.role === 'user') {
            return (
              <li key={message.id} className="question animate-rise-message mt-12 flex justify-end first:mt-0">
                <Question content={message.content} />
              </li>
            )
          }
          const previous = messages[index - 1]
          const question = previous?.role === 'user' ? previous.content : ''
          return (
            <li key={message.id} className="reply animate-rise-message mt-4">
              <Reply
                question={question}
                message={message}
                onRetry={index === messages.length - 1 && message.retryable !== false ? onRetry : undefined}
                ratings={ratings?.get(message.id)}
                onRate={onRate}
                onNote={onNote}
                onSignIn={onSignIn}
                onOpenBilling={onOpenBilling}
              />
            </li>
          )
        })}
      </ol>
    </TooltipProvider>
  )
}

/** A question; one too long for the fold opens and closes on a click. */
function Question({ content }: { content: string }) {
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  const text = useRef<HTMLHeadingElement>(null)
  const id = useId()

  // Measure once the question has width, and again if it changes. Only the folded height can tell.
  useLayoutEffect(() => {
    const element = text.current
    if (!element || open) return
    const measure = () => setLong(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [content, open])

  const toggle = () => setOpen((value) => !value)

  return (
    <Bubble
      variant="ghost"
      align="end"
      className="max-w-[85%] data-[variant=ghost]:max-w-[85%] *:data-[slot=bubble-content]:rounded-[22px] *:data-[slot=bubble-content]:rounded-br-[6px] *:data-[slot=bubble-content]:border *:data-[slot=bubble-content]:border-moss-primary-border *:data-[slot=bubble-content]:bg-moss-primary-soft *:data-[slot=bubble-content]:px-4 *:data-[slot=bubble-content]:py-3 *:data-[slot=bubble-content]:text-foreground"
    >
      <BubbleContent
        className={cn(
          'question-bubble group/question relative',
          long && 'cursor-pointer pb-6',
        )}
        data-long={long || undefined}
        data-open={open || undefined}
        onClick={
          long
            ? (event) => {
                // Selecting text in the question is not a request to fold it.
                const selection = getSelection()
                if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
                toggle()
              }
            : undefined
        }
      >
        <h2
          id={id}
          ref={text}
          className="question-text text-[0.9375rem] leading-[1.4] font-normal whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {content}
        </h2>
        {long && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="absolute right-2 bottom-1 size-6 rounded-sm text-muted-foreground after:absolute after:-inset-2 hover:bg-transparent hover:text-foreground group-hover/question:text-foreground md:after:hidden"
            aria-expanded={open}
            aria-controls={id}
            aria-label={open ? 'Collapse question' : 'Expand question'}
            onClick={(event) => {
              event.stopPropagation()
              toggle()
            }}
          >
            <ChevronDownIcon className={cn('size-4 transition-transform duration-200', open && 'rotate-180')} />
          </Button>
        )}
      </BubbleContent>
    </Bubble>
  )
}

interface ReplyProps {
  question: string
  message: Message
  onRetry: (() => void) | undefined
  ratings: AnswerRatings | undefined
  onRate: RateHandler | undefined
  onNote: NoteHandler | undefined
  onSignIn: (() => void) | undefined
  onOpenBilling: (() => void) | undefined
}

const Reply = memo(function Reply({
  question,
  message,
  onRetry,
  ratings,
  onRate,
  onNote,
  onSignIn,
  onOpenBilling,
}: ReplyProps) {
  const { id, content, status, progress, errorStatus } = message

  if (status === 'error') {
    const showBilling = errorStatus === 402 && onOpenBilling
    const showSignIn = (errorStatus === 401 || errorStatus === 403) && onSignIn
    return (
      <Alert
        variant="destructive"
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border-moss-danger-border bg-moss-danger-soft px-4 py-3 text-[0.8125rem] text-destructive"
      >
        <AlertTriangleIcon className="size-4 shrink-0 translate-y-0 text-destructive" />
        <p className="min-w-56 flex-1 text-[0.8125rem] leading-[1.4] text-destructive">{message.error}</p>
        {showBilling && (
          <Button asChild size="sm" className="rounded-[10px] font-medium">
            <a
              href="/billing"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                event.preventDefault()
                onOpenBilling()
              }}
            >
              View plans
            </a>
          </Button>
        )}
        {showSignIn && (
          <Button type="button" size="sm" className="rounded-[10px] font-medium" onClick={onSignIn}>
            Sign in
          </Button>
        )}
        {onRetry && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRetry}
            className="rounded-[10px] text-foreground hover:bg-moss-hover hover:text-foreground"
          >
            <RotateCcwIcon className="size-4" />
            Try again
          </Button>
        )}
      </Alert>
    )
  }

  const waiting = status === 'streaming' && !content
  const actions = status !== 'streaming' && content ? <AnswerActions question={question} content={content} /> : null
  const canRate = Boolean(onRate && onNote && !status && content)

  return (
    <>
      {waiting ? (
        <p className="flex items-center gap-3 text-[0.9375rem] font-medium text-muted-foreground" role="status" aria-live="polite">
          <span
            className="grid size-6 shrink-0 place-items-center rounded-full border border-moss-primary-border bg-moss-primary-soft"
            aria-hidden="true"
          >
            <Spinner role={undefined} aria-label={undefined} aria-hidden="true" className="size-3.5 text-primary" />
          </span>
          <span>{progress || 'Thinking…'}</span>
        </p>
      ) : content ? (
        <Answer content={content} />
      ) : null}
      {(status === 'stopped' || (!waiting && !content)) && (
        <p className="mt-2 text-[0.8125rem] italic text-moss-subtle">
          {content ? 'Stopped before the answer finished.' : 'Stopped.'}
        </p>
      )}
      {canRate && onRate && onNote ? (
        <div className="reply-actions mt-3">
          <AnswerFeedback
            ratings={ratings}
            onRate={(rating: Rating | null) => onRate(id, rating)}
            onNote={(note) => onNote(id, note)}
            trailing={actions}
          />
        </div>
      ) : actions ? (
        <div className="reply-actions mt-3 flex justify-end">{actions}</div>
      ) : null}
    </>
  )
})
