import { beforeEach, describe, expect, it, vi } from 'vitest'

import { readMigratedStorage, writeStorage } from './storage.ts'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe('storage key migration', () => {
  it('migrates a legacy value once and removes the legacy key', () => {
    localStorage.setItem('legacy.theme', 'dark')

    expect(readMigratedStorage(localStorage, 'HomoeoLM.theme', 'legacy.theme')).toBe('dark')
    expect(localStorage.getItem('HomoeoLM.theme')).toBe('dark')
    expect(localStorage.getItem('legacy.theme')).toBeNull()
  })

  it('prefers the new key when both exist', () => {
    localStorage.setItem('legacy.theme', 'dark')
    localStorage.setItem('HomoeoLM.theme', 'light')

    expect(readMigratedStorage(localStorage, 'HomoeoLM.theme', 'legacy.theme')).toBe('light')
  })

  it('keeps the legacy value intact when writing the migrated key fails', () => {
    localStorage.setItem('legacy.library.v1', '[{"id":"a"}]')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })

    expect(readMigratedStorage(localStorage, 'HomoeoLM.library.v1', 'legacy.library.v1')).toBe('[{"id":"a"}]')
    expect(localStorage.getItem('legacy.library.v1')).toBe('[{"id":"a"}]')
  })

  it('writes and clears while cleaning up any legacy key', () => {
    sessionStorage.setItem('legacy.pendingMerge', 'old')
    writeStorage(sessionStorage, 'HomoeoLM.pendingMerge', 'new', 'legacy.pendingMerge')
    expect(sessionStorage.getItem('HomoeoLM.pendingMerge')).toBe('new')
    expect(sessionStorage.getItem('legacy.pendingMerge')).toBeNull()

    sessionStorage.setItem('legacy.pendingMerge', 'stale')
    writeStorage(sessionStorage, 'HomoeoLM.pendingMerge', null, 'legacy.pendingMerge')
    expect(sessionStorage.getItem('HomoeoLM.pendingMerge')).toBeNull()
    expect(sessionStorage.getItem('legacy.pendingMerge')).toBeNull()
  })
})
