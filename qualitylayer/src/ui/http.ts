export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly url?: string,
    readonly detail?: unknown,
  ) {
    super(message)
  }
}

const licenceListeners = new Set<(refusal: ApiError) => void>()

/** Work was refused for want of a licence (402), wherever it was asked for. */
export function onLicenceRefused(listener: (refusal: ApiError) => void): () => void {
  licenceListeners.add(listener)
  return () => {
    licenceListeners.delete(listener)
  }
}

/** A 402's error as the App knows it: its reason and dates stay in `detail`, and the page is told. */
export function licenceRefusal(error: { code?: string; message?: string; url?: string }): ApiError {
  const refusal = new ApiError(
    error.message ?? "A licence is required.",
    402,
    error.code ?? "licence_required",
    error.url,
    error,
  )
  for (const listener of licenceListeners) listener(refusal)
  return refusal
}

/** Asking for the licence itself: its page says what came back. */
const asksLicence = (path: string) => /^\/api\/(?:setup\/)?licence\b/.test(path)

/** What the person reads when the App's own server gives no answer at all. */
export const UNREACHABLE = "The App cannot reach QualityLayer on this computer."

/** `fetch`, where the browser's words for a server that is away ("Failed to fetch") are the App's. */
async function answered(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init)
  } catch (cause) {
    throw cause instanceof TypeError
      ? new TypeError(`${UNREACHABLE} Try again in a moment.`, { cause })
      : cause
  }
}

export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await answered(path, {
    ...init,
    ...(!init?.method || init.method === "GET"
      ? { signal: init?.signal ?? AbortSignal.timeout(15_000) }
      : {}),
    // A form sets its own content type, with the boundary.
    headers:
      init?.body instanceof FormData
        ? { ...init.headers }
        : { "content-type": "application/json", ...init?.headers },
  })
  const text = await response.text()
  let payload: Record<string, unknown> = {}
  try {
    payload = JSON.parse(text) as Record<string, unknown>
  } catch {
    payload = { ok: false, error: { code: "http", message: text || response.statusText } }
  }
  if (!response.ok || payload.ok !== true) {
    const error = (payload.error ?? {}) as { code?: string; message?: string; url?: string }
    const preserveError =
      error.code === "share_refused" ||
      path.includes("/interaction/docs/") ||
      path.endsWith("/public-link")
    const reads = init?.method === undefined || init.method === "GET"
    if (response.status === 402 && !reads && !asksLicence(path)) throw licenceRefusal(error)
    const detail =
      response.status === 409
        ? payload
        : preserveError || response.status === 402
          ? error
          : undefined
    throw new ApiError(
      error.message ?? "The App did not accept that. Try again.",
      response.status,
      error.code ?? "http",
      error.url,
      detail,
    )
  }
  return payload as T
}
