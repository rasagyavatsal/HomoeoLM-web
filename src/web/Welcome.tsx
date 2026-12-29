import { useState } from 'react'

import { greeting } from './greetings.ts'

/** The empty chat greeting: a time-of-day greeting, personalized when signed in. */
export function Welcome({ name }: { name?: string | null }) {
  const [openedAt] = useState(() => new Date())
  const line = greeting(openedAt, name)
  return (
    <div className="welcome">
      <h1 className="tagline">
        <span className="tagline-text">{line}</span>
      </h1>
    </div>
  )
}
