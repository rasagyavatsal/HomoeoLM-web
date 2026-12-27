/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

// Vitest runs from the repository root.
const SERVER_CONTRACTS_CANDIDATES = [
  resolve('../HomoeoLM-server/src/contracts.ts'),
  resolve('../HomeoRemedica-server/src/contracts.ts'),
]
const SERVER_CONTRACTS = SERVER_CONTRACTS_CANDIDATES.find((candidate) => existsSync(candidate))

// The deploy workflow checks the same; this catches it with a HomoeoLM-server checkout beside this one.
it.skipIf(!SERVER_CONTRACTS)(
  'is a copy of HomoeoLM-server/src/contracts.ts; run `npm run contracts` after it changes',
  () => {
    expect(readFileSync('src/web/contracts.ts', 'utf8')).toBe(readFileSync(SERVER_CONTRACTS!, 'utf8'))
  },
)
