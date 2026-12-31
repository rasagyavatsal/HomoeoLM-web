/** Lightweight HTTP and error helpers for the HomoeoLM API (no schema validation dependency). */

export const FALLBACK_DETAIL = 'Something went wrong. Please try again.'
export const INTERRUPTED_DETAIL = 'The answer stopped before it finished. Please try again.'

const DEFAULT_PROD_API_ORIGIN = 'https://homoeolm-619837289655.asia-south1.run.app'

/** An error whose message is written for the reader. */
export class ShownError extends Error {
  override name = 'ShownError'
}

/** A failed request, with a message that is safe to show. */
export class ApiError extends ShownError {
  override name = 'ApiError'
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    if (code) this.code = code
  }
}

export async function failure(response: Response): Promise<ApiError> {
  let detail: unknown
  let code: unknown
  try {
    const payload = (await response.json()) as { detail?: unknown; code?: unknown }
    detail = payload.detail
    code = payload.code
  } catch {
    // Not JSON, such as a proxy's error page.
  }
  return new ApiError(
    typeof detail === 'string' && detail ? detail : FALLBACK_DETAIL,
    response.status,
    typeof code === 'string' ? code : undefined,
  )
}

/** A message to show for any error a request may throw. */
export function errorMessage(error: unknown): string {
  if (error instanceof ShownError) return error.message
  if (error instanceof TypeError) return 'The server could not be reached. Check your connection and try again.'
  return FALLBACK_DETAIL
}

/**
 * The address of an API path:
 * - uses `VITE_API_ORIGIN` when defined (including `''` for explicit same-origin)
 * - falls back to `VITE_API_BASE_URL`
 * - in dev mode uses same-origin (Vite proxies `/api` to localhost:8000)
 * - in production builds without an explicit env var calls Cloud Run
 */
export function apiUrl(path: string): string {
  const origin =
    import.meta.env.VITE_API_ORIGIN !== undefined
      ? String(import.meta.env.VITE_API_ORIGIN)
      : import.meta.env.VITE_API_BASE_URL !== undefined
        ? String(import.meta.env.VITE_API_BASE_URL)
        : import.meta.env.PROD
          ? DEFAULT_PROD_API_ORIGIN
          : ''
  return origin.replace(/\/+$/, '') + path
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), init)
  if (!response.ok) throw await failure(response)
  return (await response.json()) as T
}

/** Best-effort wakeup for the scale-to-zero HomoeoLM-1 Memory Model instance. */
export async function warmup(token?: string | null): Promise<void> {
  try {
    await fetch(apiUrl('/api/warmup'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: '{}',
    })
  } catch {
    // Best-effort warmup; asking a question retries if the instance is still cold.
  }
}
