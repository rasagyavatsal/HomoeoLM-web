import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { ArrowUpIcon, CheckIcon } from 'lucide-react'

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Toggle } from '@/components/ui/toggle'
import type { AnswerRatings, FeedbackReason, Rating } from './contracts.ts'
import { RatingButtons } from './Rating.tsx'
import type { AnswerNote } from './useFeedback.ts'

// The server's limit.
const MAX_COMMENT_CHARS = 1_000

// HomoeoLM-1 returns no passage citations, so omit `irrelevant_sources`.
const REASONS: { key: FeedbackReason; label: string }[] = [
  { key: 'wrong_remedy', label: 'Wrong remedy' },
  { key: 'missing_information', label: 'Missing information' },
  { key: 'unclear', label: 'Unclear' },
]

const UNRATED: AnswerRatings = { answer: null, sources: {}, reasons: [], comment: null }

interface AnswerFeedbackProps {
  ratings: AnswerRatings | undefined
  onRate: (rating: Rating | null) => void
  /** Resolves with whether the note was saved. */
  onNote: (note: AnswerNote) => Promise<boolean>
  /** Action buttons shown at the trailing end of the thumbs row (copy, share, report). */
  trailing?: ReactNode
}

/**
 * Thumbs for an answer. Choosing one opens a box for a comment, with reasons to pick when the
 * answer was rated down; choosing it again while the box is open takes the rating back.
 */
export function AnswerFeedback({ ratings = UNRATED, onRate, onNote, trailing }: AnswerFeedbackProps) {
  const { answer: rating, reasons, comment } = ratings
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  // Counts comments sent, so each one plays its check afresh.
  const [sent, setSent] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  // A rating undone because it could not be saved closes the box too.
  const shown = open && rating !== null

  const choose = (next: Rating | null) => {
    if (next === null) {
      setOpen(false)
      onRate(null)
      return
    }
    if (next !== rating) onRate(next)
    if (!shown) {
      // A new rating starts a fresh comment; reopening the same rating restores its saved comment.
      setDraft(next === rating ? (comment ?? '') : '')
      setSent(0)
    } else if (next !== rating) {
      setDraft('')
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!shown) return
    field.current?.focus({ preventScroll: true })
    const keepVisible = () => root.current?.scrollIntoView({ block: 'nearest' })
    keepVisible()
    const el = panel.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(keepVisible)
    observer.observe(el)
    return () => observer.disconnect()
  }, [shown])

  // Grow with the text, up to max-h-32.
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [draft, shown])

  // A click elsewhere closes a box with nothing typed in it.
  useEffect(() => {
    if (!shown) return
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node) && !field.current?.value.trim()) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [shown])

  const toggleReason = (reason: FeedbackReason) => {
    void onNote({ reasons: reasons.includes(reason) ? reasons.filter((r) => r !== reason) : [...reasons, reason] })
  }

  const changed = draft.trim() !== (comment ?? '')

  function submit(event?: FormEvent) {
    event?.preventDefault()
    setOpen(false)
    if (!changed) return
    setSent((count) => count + 1)
    // Reopen with the text still there if it could not be saved.
    onNote({ comment: draft }).then((saved) => saved || setOpen(true))
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape') {
      setOpen(false)
      root.current?.querySelector<HTMLButtonElement>('.rating-button[aria-pressed="true"]')?.focus()
    }
  }

  return (
    <div ref={root} className="scroll-mb-3">
      <div className="flex items-center gap-2">
        <RatingButtons
          rating={rating}
          onRate={choose}
          label="Rate this answer"
          up="Helpful"
          down="Not helpful"
          clears={shown}
        />
        {sent > 0 && !shown && (
          <span key={sent} className="feedback-sent inline-grid text-primary" aria-hidden="true">
            <CheckIcon className="size-4" />
          </span>
        )}
        {trailing && <div className="ml-auto">{trailing}</div>}
      </div>

      {/* Kept in the page while closed, so it can slide shut. */}
      <div
        ref={panel}
        className="feedback-panel"
        data-open={shown || undefined}
        inert={!shown}
        aria-hidden={!shown || undefined}
      >
        <div className="min-h-0 max-w-[34rem] overflow-hidden">
          {rating === 'down' && (
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="What went wrong">
              {REASONS.map(({ key, label }, index) => (
                <Toggle
                  key={key}
                  variant="outline"
                  size="sm"
                  pressed={reasons.includes(key)}
                  onPressedChange={() => toggleReason(key)}
                  style={{ '--chip': index } as CSSProperties}
                  className="feedback-reason h-7 rounded-full border-border bg-card px-3 text-xs font-medium text-muted-foreground hover:border-moss-border-strong hover:bg-card hover:text-foreground aria-pressed:border-moss-primary-border aria-pressed:bg-moss-primary-soft aria-pressed:text-primary"
                >
                  {label}
                </Toggle>
              ))}
            </div>
          )}

          <form onSubmit={submit} className="mt-2">
            <InputGroup className="h-auto items-end gap-1 rounded-[10px] border-moss-border-strong bg-popover p-1 pl-3 shadow-none focus-within:border-primary focus-within:ring-0 has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:border-primary has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-0 dark:bg-popover">
              <InputGroupTextarea
                ref={field}
                rows={1}
                value={draft}
                maxLength={MAX_COMMENT_CHARS}
                aria-label="Comment"
                placeholder={rating === 'down' ? 'What was missing or wrong?' : 'What helped?'}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
                className="max-h-32 min-h-0 resize-none py-1 text-[0.8125rem] leading-[1.4] text-foreground placeholder:text-moss-subtle md:text-[0.8125rem]"
              />
              <InputGroupAddon align="inline-end" className="self-end p-0">
                <InputGroupButton
                  type="submit"
                  variant="default"
                  size="icon-xs"
                  disabled={!changed}
                  aria-label="Send comment"
                  className="size-7 rounded-[6px] bg-primary text-primary-foreground transition-transform hover:bg-moss-primary-hover active:scale-92 disabled:bg-moss-selected disabled:text-moss-subtle disabled:opacity-100"
                >
                  <ArrowUpIcon className="size-4" />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </form>
        </div>
      </div>
    </div>
  )
}
