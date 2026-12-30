import { type FormEvent, type KeyboardEvent, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { ArrowUpIcon, SquareIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

// The server's limit on one question.
export const MAX_QUESTION_CHARS = 4_000
export const COUNTER_FROM = MAX_QUESTION_CHARS - 500
const MODEL_NAME = 'HomoeoLM-1'

export interface ComposerHandle {
  focus(): void
}

interface ComposerProps {
  draft: string
  onDraftChange: (value: string) => void
  compact?: boolean
  busy: boolean
  /** Return `false` to keep the draft in the composer (for example when prompting to sign in). */
  onAsk: (question: string) => boolean | void
  onStop: () => void
  onFocus?: (() => void) | undefined
  /** Elevated presentation when floating over the MossPixels empty stage. */
  floating?: boolean
  ref?: Ref<ComposerHandle>
}

/** The question box built with shadcn InputGroup: Enter sends, Shift+Enter adds a line. */
export function Composer({
  draft,
  onDraftChange,
  compact = false,
  busy,
  onAsk,
  onStop,
  onFocus,
  floating = false,
  ref,
}: ComposerProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
  }, [])
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus() }), [])

  // Grow with the text, up to max-h-48 (12rem).
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [draft])

  const canSend = draft.trim() !== '' && !busy

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!canSend) return
    if (onAsk(draft) !== false) onDraftChange('')
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <form onSubmit={submit}>
      <InputGroup
        className={cn(
          'composer h-auto flex-col items-stretch gap-1 rounded-[22px] border border-moss-border-strong p-0 shadow-[0_2px_8px_rgb(0_0_0_/_0.4),0_10px_28px_rgb(0_0_0_/_0.45)] transition-[border-color,box-shadow] duration-150',
          'dark:bg-popover',
          floating &&
            'bg-card dark:bg-card shadow-[0_14px_44px_rgb(0_0_0_/_0.6),0_0_0_1px_rgb(163_227_95_/_0.08)]',
          'focus-within:border-primary focus-within:ring-[3px] focus-within:ring-moss-primary-soft',
          'has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:border-primary has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-[3px] has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-moss-primary-soft',
        )}
      >
        <label htmlFor="question" className="sr-only">
          Your question
        </label>
        <InputGroupTextarea
          id="question"
          ref={field}
          rows={1}
          value={draft}
          maxLength={MAX_QUESTION_CHARS}
          placeholder={compact ? 'Ask about a remedy or symptom…' : 'Ask about a remedy, symptom or principle…'}
          onChange={(event) => onDraftChange(event.target.value.slice(0, MAX_QUESTION_CHARS))}
          onFocus={() => {
            if (mounted.current) onFocus?.()
          }}
          onKeyDown={onKeyDown}
          autoFocus
          className="max-h-48 min-h-0 w-full resize-none px-4 pt-3.5 pb-1 text-[0.9375rem] leading-[1.4] text-foreground placeholder:text-moss-subtle md:text-[0.9375rem]"
        />

        {draft.length >= COUNTER_FROM && (
          <span className="self-end px-4 text-xs text-moss-subtle tabular-nums" aria-live="polite">
            {draft.length.toLocaleString()} / {MAX_QUESTION_CHARS.toLocaleString()}
          </span>
        )}

        <InputGroupAddon align="block-end" className="w-full min-w-0 flex-wrap justify-between gap-2 px-3 pt-1 pb-2.5">
          <Badge
            variant="outline"
            aria-label={`Model: ${MODEL_NAME}`}
            className="h-[1.85rem] max-w-full min-w-0 truncate rounded-full border-border bg-moss-sunken px-3 text-xs font-semibold tracking-[0.01em] text-muted-foreground select-none"
          >
            {MODEL_NAME}
          </Badge>

          <div className="flex items-center gap-2">
            {busy ? (
              <InputGroupButton
                type="button"
                variant="outline"
                onClick={onStop}
                aria-label="Stop answering"
                className="h-9 w-10 rounded-full border-moss-primary-border bg-moss-primary-soft p-0 text-primary transition-transform hover:bg-moss-primary-soft-hover hover:text-primary active:scale-95"
              >
                <SquareIcon className="size-3.5 fill-current" />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                variant="default"
                disabled={!canSend}
                aria-label="Send question"
                className="h-9 w-10 rounded-full bg-primary p-0 text-primary-foreground transition-transform hover:bg-moss-primary-hover active:scale-95 disabled:bg-moss-selected disabled:text-moss-subtle disabled:opacity-100"
              >
                <ArrowUpIcon className="size-5" />
              </InputGroupButton>
            )}
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
