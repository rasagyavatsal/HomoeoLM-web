/** Read `key` from `storage`, returning `null` if unavailable or unreadable. */
export function readStorage(storage: Storage | undefined, key: string): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

/** Write or clear `key` in `storage`. */
export function writeStorage(storage: Storage | undefined, key: string, value: string | null): void {
  if (!storage) return
  if (value === null) storage.removeItem(key)
  else storage.setItem(key, value)
}
