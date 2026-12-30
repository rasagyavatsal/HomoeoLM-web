import { type CSSProperties, useState } from 'react'
import { ThumbsDownIcon, ThumbsUpIcon } from 'lucide-react'

import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Rating } from './contracts.ts'

const SPARKS = 6

interface RatingButtonsProps {
  rating: Rating | null
  onRate: (rating: Rating | null) => void
  /** The group's name, such as "Rate this answer". */
  label: string
  /** The thumbs' names, such as "Helpful" and "Not helpful". */
  up: string
  down: string
  /** Whether pressing the chosen thumb again takes the rating back, or rates the same again. */
  clears?: boolean
}

/** Thumbs up and down built with shadcn Toggle; pressing the chosen thumb again takes the rating back. */
export function RatingButtons({ rating, onRate, label, up, down, clears = true }: RatingButtonsProps) {
  // Counts thumbs-ups, so each one plays its burst afresh.
  const [bursts, setBursts] = useState(0)

  const choose = (choice: Rating) => {
    const next = rating === choice && clears ? null : choice
    if (next === 'up' && rating !== 'up') setBursts((count) => count + 1)
    onRate(next)
  }

  return (
    <div className="rating inline-flex items-center gap-0.5" role="group" aria-label={label} data-rated={rating ?? undefined}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={rating === 'up'}
            onPressedChange={() => choose('up')}
            data-choice="up"
            aria-label={up}
            className="rating-button relative size-7 min-w-0 rounded-md p-0 text-moss-subtle hover:bg-moss-hover hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-primary"
          >
            <ThumbsUpIcon className="size-4" />
            {bursts > 0 && rating === 'up' && (
              <span key={bursts} className="rating-burst" aria-hidden="true">
                {Array.from({ length: SPARKS }, (_, index) => (
                  <i key={index} style={{ '--spark': index } as CSSProperties} />
                ))}
              </span>
            )}
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{up}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={rating === 'down'}
            onPressedChange={() => choose('down')}
            data-choice="down"
            aria-label={down}
            className="rating-button relative size-7 min-w-0 rounded-md p-0 text-moss-subtle hover:bg-moss-hover hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground"
          >
            <ThumbsDownIcon className="size-4" />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{down}</TooltipContent>
      </Tooltip>
    </div>
  )
}
