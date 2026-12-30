import { useState } from 'react'

import { greeting } from './greetings.ts'

/** The empty chat greeting: a time-of-day greeting, personalized when signed in. */
export function Welcome({ name }: { name?: string | null }) {
  const [openedAt] = useState(() => new Date())
  const line = greeting(openedAt, name)
  return (
    <div className="welcome flex w-full max-w-full flex-col items-center p-0">
      <h1 className="font-brand w-full max-w-full text-center text-[clamp(1.8rem,4vw,2.5rem)] leading-[1.2] font-semibold tracking-[-0.025em] text-balance [overflow-wrap:anywhere] text-foreground [filter:drop-shadow(0_1px_3px_rgb(0_0_0_/_0.95))_drop-shadow(0_2px_16px_rgb(0_0_0_/_0.9))]">
        <span className="tagline-text">{line}</span>
      </h1>
    </div>
  )
}
