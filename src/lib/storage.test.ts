import { beforeEach, describe, expect, it, vi } from 'vitest'

import { readStorage, writeStorage } from './storage.ts'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe('storage helpers', () => {
  it('reads stored values and returns null when absent or unreadable', () => {
    expect(readStorage(localStorage, 'HomoeoLM.theme')).toBeNull()

    localStorage.setItem('HomoeoLM.theme', 'dark')
    expect(readStorage(localStorage, 'HomoeoLM.theme')).toBe('dark')

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    expect(readStorage(localStorage, 'HomoeoLM.theme')).toBeNull()
  })

  it('writes and clears values in storage', () => {
    writeStorage(sessionStorage, 'HomoeoLM.pendingMerge', 'new')
    expect(sessionStorage.getItem('HomoeoLM.pendingMerge')).toBe('new')

    writeStorage(sessionStorage, 'HomoeoLM.pendingMerge', null)
    expect(sessionStorage.getItem('HomoeoLM.pendingMerge')).toBeNull()
  })
})
