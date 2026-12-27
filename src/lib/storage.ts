function toKeys(legacyKey?: string | readonly string[]): readonly string[] {
  if (!legacyKey) return []
  return typeof legacyKey === 'string' ? [legacyKey] : legacyKey
}

/** Read `key` from `storage`, migrating once from the first present `legacyKey` if `key` is absent. */
export function readMigratedStorage(
  storage: Storage | undefined,
  key: string,
  legacyKey: string | readonly string[],
): string | null {
  if (!storage) return null
  try {
    const current = storage.getItem(key)
    if (current !== null) return current
    const keys = toKeys(legacyKey)
    for (const candidate of keys) {
      const legacy = storage.getItem(candidate)
      if (legacy === null) continue
      try {
        storage.setItem(key, legacy)
        for (const old of keys) storage.removeItem(old)
      } catch {
        // Keep reading the legacy value if persisting the migrated key fails (for example, quota).
      }
      return legacy
    }
    return null
  } catch {
    return null
  }
}

/** Write or clear `key` in `storage` and remove any remaining `legacyKey` entries. */
export function writeStorage(
  storage: Storage | undefined,
  key: string,
  value: string | null,
  legacyKey?: string | readonly string[],
): void {
  if (!storage) return
  if (value === null) storage.removeItem(key)
  else storage.setItem(key, value)
  for (const old of toKeys(legacyKey)) storage.removeItem(old)
}
