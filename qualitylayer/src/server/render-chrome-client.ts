import type { PageEvent } from "./render-diagnostics.ts"
import { captureRequestAllowed } from "./render-locate.ts"

export type Send = ((
  method: string,
  params?: object,
  session?: string,
) => Promise<Record<string, unknown>>) & {
  allowDocument(session: string, url: string): void
  allowOrigin(session: string, origin: string): void
  /** Events of one session, until the returned function is called; `QL.blocked` is a request the policy failed. */
  onEvent(session: string, handler: (event: PageEvent) => void): () => void
}

type ClientState = {
  waiting: Map<number, { answer: (reply: Record<string, unknown>) => void; fail: () => void }>
  gone: boolean
  documents: Map<string, string>
  origins: Map<string, string>
  listeners: Map<string, (event: PageEvent) => void>
}

function isRequestAllowed(state: ClientState, sessionId: string, url: string): boolean {
  const origin = state.origins.get(sessionId)
  if (origin !== undefined) return captureRequestAllowed(origin, url)
  const allowed = state.documents.get(sessionId)
  return allowed !== undefined && (url === allowed || /^(data:|blob:)/.test(url))
}

function handlePausedRequest(
  state: ClientState,
  send: Send,
  sessionId: string,
  request: { requestId: string; request: { url: string } },
): void {
  const url = request.request.url.split("#")[0] ?? ""
  const safe = isRequestAllowed(state, sessionId, url)
  if (!safe) state.listeners.get(sessionId)?.({ method: "QL.blocked", params: { url } })
  void send(
    safe ? "Fetch.continueRequest" : "Fetch.failRequest",
    { requestId: request.requestId, ...(!safe ? { errorReason: "BlockedByClient" } : {}) },
    sessionId,
  ).catch(() => {})
}

function dispatchSocketMessage(
  state: ClientState,
  send: Send,
  message: Record<string, unknown>,
): void {
  if (typeof message.id === "number") {
    state.waiting.get(message.id)?.answer(message)
    return
  }
  if (typeof message.method !== "string" || typeof message.sessionId !== "string") return
  if (message.method === "Fetch.requestPaused") {
    handlePausedRequest(
      state,
      send,
      message.sessionId,
      message.params as { requestId: string; request: { url: string } },
    )
    return
  }
  state.listeners.get(message.sessionId)?.({
    method: message.method,
    params: (message.params ?? {}) as Record<string, unknown>,
  })
}

/** The browser ended before it answered: nothing asked of it will be answered. */
export class ChromeGone extends Error {}

export function createDevtoolsClient(socket: WebSocket): { send: Send; nextId: () => number } {
  let id = 0
  const state: ClientState = {
    waiting: new Map(),
    gone: false,
    documents: new Map(),
    origins: new Map(),
    listeners: new Map(),
  }
  const send: Send = Object.assign(
    (method: string, params: object = {}, session?: string): Promise<Record<string, unknown>> =>
      new Promise((done, fail) => {
        const gone = () => fail(new ChromeGone(`Chrome ended before ${method}`))
        if (state.gone) return gone()
        const n = ++id
        const timer = setTimeout(() => {
          state.waiting.delete(n)
          fail(new Error(`${method} took too long`))
        }, 30_000)
        const settle = () => {
          clearTimeout(timer)
          state.waiting.delete(n)
        }
        state.waiting.set(n, {
          answer: (message) => {
            settle()
            const error = message.error as { message?: string } | undefined
            if (error !== undefined) fail(new Error(`${method}: ${error.message ?? "failed"}`))
            else done((message.result ?? {}) as Record<string, unknown>)
          },
          fail: () => {
            settle()
            gone()
          },
        })
        socket.send(
          JSON.stringify({ id: n, method, params, ...(session ? { sessionId: session } : {}) }),
        )
      }),
    {
      allowDocument: (session: string, url: string) => {
        state.documents.set(session, url)
      },
      allowOrigin: (session: string, origin: string) => {
        state.origins.set(session, origin)
      },
      onEvent: (session: string, handler: (event: PageEvent) => void) => {
        state.listeners.set(session, handler)
        return () => {
          state.listeners.delete(session)
        }
      },
    },
  )
  socket.addEventListener("message", (event) => {
    dispatchSocketMessage(state, send, JSON.parse(String(event.data)) as Record<string, unknown>)
  })
  socket.addEventListener("close", () => {
    state.gone = true
    for (const { fail } of [...state.waiting.values()]) fail()
  })
  return { send, nextId: () => ++id }
}
