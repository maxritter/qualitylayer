import type { DevtoolsSend } from "./chrome-pointer.ts"

// biome-ignore lint/suspicious/noExplicitAny: DevTools events are untyped JSON
export type DevtoolsListener = (message: any) => void

export function openDevtoolsSocket(address: string): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(address)
    const done = (error?: Error) => {
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(ws)
    }
    const timer = setTimeout(
      () => done(new Error("the DevTools socket did not open in 30 s")),
      30_000,
    )
    ws.addEventListener("open", () => done(), { once: true })
    ws.addEventListener("error", () => done(new Error("the DevTools socket did not open")), {
      once: true,
    })
  })
}

function sendTimeoutLabel(params: object): string {
  const expression = (params as { expression?: unknown }).expression
  return typeof expression === "string"
    ? ` (evaluating ${JSON.stringify(expression.slice(0, 120))})`
    : ""
}

function dispatchMessage(
  // biome-ignore lint/suspicious/noExplicitAny: DevTools replies are untyped JSON
  waiting: Map<number, (reply: any) => void>,
  listeners: DevtoolsListener[],
  raw: unknown,
): void {
  const message = JSON.parse(String(raw))
  if (message.id !== undefined) {
    const answer = waiting.get(message.id)
    if (typeof answer === "function") answer(message)
  } else for (const listen of listeners) listen(message)
}

export function createDevtoolsClient(ws: WebSocket) {
  let id = 0
  // biome-ignore lint/suspicious/noExplicitAny: DevTools replies are untyped JSON
  const waiting = new Map<number, (reply: any) => void>()
  const listeners: DevtoolsListener[] = []
  ws.addEventListener("message", (event) => dispatchMessage(waiting, listeners, event.data))
  ws.addEventListener("close", () => {
    for (const reply of waiting.values())
      reply({ error: { message: "Chrome disconnected: the DevTools socket closed" } })
    waiting.clear()
  })
  const nextId = () => ++id
  const send: DevtoolsSend = (method, params = {}, sessionId) =>
    new Promise((ok, no) => {
      if (ws.readyState !== WebSocket.OPEN) {
        no(new Error(`${method}: Chrome disconnected`))
        return
      }
      const n = nextId()
      const timer = setTimeout(() => {
        waiting.delete(n)
        no(new Error(`${method}: Chrome did not answer within 30 s${sendTimeoutLabel(params)}`))
      }, 30_000)
      waiting.set(n, (message) => {
        clearTimeout(timer)
        waiting.delete(n)
        if (message.error) no(new Error(`${method}: ${message.error.message}`))
        else ok(message.result)
      })
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  return { send, listeners, nextId }
}
