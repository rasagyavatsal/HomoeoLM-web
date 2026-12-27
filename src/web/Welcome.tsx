import { useState } from 'react'

import { BrandMark } from '@/components/BrandMark'
import { greeting } from './greetings.ts'

/** The empty chat greeting: HomoeoLM vial emblem over a time-of-day greeting, personalized when signed in. */
export function Welcome({ name }: { name?: string | null }) {
  const [openedAt] = useState(() => new Date())
  const line = greeting(openedAt, name)
  return (
    <div className="welcome">
      <div className="welcome-emblem" aria-hidden="true">
        <BrandMark className="welcome-emblem-icon" />
      </div>
      <h1 className="tagline">
        <span className="tagline-text">{line}</span>
      </h1>
    </div>
  )
}
