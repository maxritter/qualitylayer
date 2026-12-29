import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Renders, startChrome, trackRender } from "./render-chrome.ts"
import type { UrlShotSpec } from "./render-diagnostics.ts"
import { captureRequestAllowed, loopbackUrl } from "./render-locate.ts"
import { shootOne } from "./render-shoot.ts"

const fetchPage = globalThis.fetch

let activeCaptures = 0
const waitingCaptures: (() => void)[] = []

async function takeCaptureSlot(): Promise<() => void> {
  if (activeCaptures >= 2) await new Promise<void>((resolve) => waitingCaptures.push(resolve))
  else activeCaptures++
  return () => {
    const next = waitingCaptures.shift()
    if (next) next()
    else activeCaptures--
  }
}

const outsidePolicy = (request: Request, origin: string) =>
  request.method === "CONNECT" ||
  request.headers.has("upgrade") ||
  !captureRequestAllowed(origin, request.url)

const onlyReads = (request: Request) => request.method === "GET" || request.method === "HEAD"

/** The page's own request headers, without the proxy's. */
function forwardedHeaders(request: Request): Headers {
  const headers = new Headers(request.headers)
  for (const name of ["connection", "proxy-connection", "proxy-authorization", "host"])
    headers.delete(name)
  return headers
}

function relayedAnswer(response: Response): Response {
  const outgoing = new Headers(response.headers)
  outgoing.delete("content-encoding")
  outgoing.delete("content-length")
  outgoing.delete("transfer-encoding")
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: outgoing,
  })
}

/** What the page's server said last: a status, or why there is no page. */
type Answer = { status: number; failure?: string }

function createCaptureProxy(
  url: URL,
  signal: AbortSignal,
  onAnswer: (answer: Answer) => void,
): Bun.Server<undefined> {
  // DevTools' URL blocklist does not cover WebSocket handshakes. Every HTTP request, including
  // those from child frames and workers, also crosses a proxy that refuses upgrades and tunnels.
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (outsidePolicy(request, url.origin))
        return new Response("Blocked by capture policy", { status: 403 })
      const headers = forwardedHeaders(request)
      const isDocument =
        request.url === url.href || request.headers.get("sec-fetch-dest") === "document"
      try {
        const response = await fetchPage(request.url, {
          method: request.method,
          headers,
          ...(onlyReads(request) ? {} : { body: await request.arrayBuffer() }),
          redirect: "manual",
          proxy: "",
          signal,
        })
        if (isDocument) onAnswer({ status: response.status })
        return relayedAnswer(response)
      } catch {
        if (isDocument) onAnswer({ status: 502, failure: "Page unavailable" })
        return new Response("Page unavailable", { status: 502 })
      }
    },
  })
}

/** A page's picture and the status its server answered with. */
export type UrlPicture = { png: Uint8Array; status: number }

/** Capture a built page with a private profile and one origin, independently of artifact rendering. */
export const renderUrl = (chrome: string, value: string, spec: UrlShotSpec): Promise<UrlPicture> =>
  trackRender((renders) => captureUrl(chrome, value, spec, renders))

async function captureUrl(
  chrome: string,
  value: string,
  spec: UrlShotSpec,
  renders: Renders,
): Promise<UrlPicture> {
  const url = loopbackUrl(value)
  if (!Number.isInteger(spec.width) || spec.width < 240 || spec.width > 8000)
    throw new Error("Invalid capture width")
  const release = await takeCaptureSlot()
  let profile: string | undefined
  let browser: Awaited<ReturnType<typeof startChrome>> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const requests = new AbortController()
  let answered: Answer = { status: 200 }
  let proxy: Bun.Server<undefined> | undefined
  try {
    profile = await mkdtemp(join(tmpdir(), "ql-screen-chrome-"))
    proxy = createCaptureProxy(url, requests.signal, (answer) => {
      answered = answer
    })
    const options = [
      `--proxy-server=http://127.0.0.1:${proxy.port}`,
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]
    browser = await startChrome(chrome, profile, () => {}, { options, renders })
    const timeoutMs = Math.min(spec.timeoutMs ?? 20_000, 20_000)
    const timeoutMessage = spec.waitFor
      ? `Page capture timed out: selector ${spec.waitFor} unavailable`
      : "Page capture timed out"
    const png = await Promise.race([
      shootOne(browser.send, url.href, spec, {
        ...spec,
        timeoutMs,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs)
      }),
    ]).catch((cause: Error) => {
      // An error without a page of its own draws nothing: the status says more than the browser does.
      if (answered.failure !== undefined || answered.status < 400) throw cause
      throw new Error(
        `The page answered HTTP ${answered.status}, and no picture came of it: ${cause.message}`,
      )
    })
    if (answered.failure) throw new Error(answered.failure)
    return { png, status: answered.status }
  } finally {
    clearTimeout(timer)
    try {
      await browser?.stop()
    } finally {
      requests.abort()
      try {
        await proxy?.stop(true)
      } finally {
        try {
          if (profile) await rm(profile, { recursive: true, force: true })
        } finally {
          release()
        }
      }
    }
  }
}
