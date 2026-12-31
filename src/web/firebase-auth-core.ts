/**
 * Minimal tree-shaken Firebase Auth initialization for initial page load.
 *
 * Uses `initializeAuth` without `popupRedirectResolver` so Firebase does not eagerly load
 * `apis.google.com` and `/__/auth/iframe.js` (96 KiB) before the reader opens sign-in.
 */

import { getApps, initializeApp } from 'firebase/app'
import {
  type Auth,
  browserLocalPersistence,
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  onIdTokenChanged,
  signOut,
} from 'firebase/auth'

import type { AuthConfig } from './contracts.ts'

export { onIdTokenChanged, signOut }

const connectedEmulators = new WeakSet<Auth>()

export function initFirebaseAuthCore({ emulator, ...config }: AuthConfig): Auth {
  const existing = getApps().find((app) => app.name === '[DEFAULT]')
  const app = existing ?? initializeApp(config)
  let auth: Auth
  try {
    auth = initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
      ],
    })
  } catch {
    // Auth may already be initialized on this app (route transition, HMR, or tests).
    auth = getAuth(app)
  }
  if (emulator && !connectedEmulators.has(auth)) {
    try {
      connectAuthEmulator(auth, emulator, { disableWarnings: true })
    } catch {
      // Emulator may already be attached on this instance.
    }
    connectedEmulators.add(auth)
  }
  auth.useDeviceLanguage()
  return auth
}
