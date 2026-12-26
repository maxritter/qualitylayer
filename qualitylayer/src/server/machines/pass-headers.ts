// What a machine's listener reads from a browser's request and writes on the request it passes on:
// the browser's own proof (its cookies, its key, its Host and Origin) never goes through; the
// machine gets the proof this server holds for it.

import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from "node:http"

import {
  type GuardConfig,
  hasKeyHeader,
  type Refusal,
  SESSION_HEADER,
  sessionAuthority,
} from "../guard.ts"

/** Where ssh's forward to the machine ends on this computer; never a port on 127.0.0.1. */
export type LocalEnd = { socket: string } | { host: string; port: number }

/** What signs a request in on the machine. Kept in memory by the caller; never stored or logged. */
export type MachineAccess = {
  /** The machine's server key, for a request that came with this computer's key. */
  key: string
  /** The machine's session cookies (`name=value`): one with the key's authority, one without. */
  cookie: { keyPaired: string; plain: string }
}

export type PassThroughConfig = {
  /** The port to listen on; 0 takes a free one (tests). */
  port: number
  /** This computer's guard: its key, its paired browsers and its own port. */
  guard: GuardConfig
  end: LocalEnd
  /** The machine's server as it names itself: `127.0.0.1:<its port>`. */
  machineHost: string
  /** Null while the machine's session is not known: requests then answer 502. */
  access: () => MachineAccess | null
  /** Called when the machine's server did not answer a request at all (it stopped, or the forward is dead). */
  unreachable?: () => void
}

/** How a request proved itself to this computer. */
export type Proof = "key" | "paired" | "plain"

/** What a request may be passed on with, or why it is refused before the machine hears of it. */
export type Admitted = { access: MachineAccess; proof: Proof | null } | Refusal

export const NOT_CONNECTED: Refusal = { status: 502, reason: "the machine is not connected" }
export const FOREIGN_HOST: Refusal = { status: 403, reason: "foreign host" }

/** What the browser sent to prove who it is; the machine gets its own proof instead. */
const NEVER_PASSED = new Set([
  "cookie",
  "host",
  "origin",
  "referer",
  "x-qualitylayer-token",
  SESSION_HEADER,
])

const headerValue = (value: string | string[] | undefined): string | null =>
  value === undefined ? null : Array.isArray(value) ? value.join(", ") : value

/** The request as the guard reads it: the method and the headers, no body. */
export function asRequest(incoming: IncomingMessage): Request | null {
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    const text = headerValue(value)
    if (text !== null) headers.set(name, text)
  }
  const url = URL.parse(`http://${incoming.headers.host ?? ""}${incoming.url ?? "/"}`)
  if (url === null) return null
  const readOnly = incoming.method === "GET" || incoming.method === "HEAD"
  return new Request(url, { method: readOnly ? incoming.method : "POST", headers })
}

/** How this request proved itself to this computer, or null for the static shell. */
export function proofOf(request: Request, guard: GuardConfig): Proof | null {
  if (hasKeyHeader(request, guard)) return "key"
  const authority = sessionAuthority(request, guard)
  if (authority === null) return null
  return authority.keyPaired ? "paired" : "plain"
}

/** The browser's headers with its own proof replaced by the machine's. */
export function headersFor(
  incoming: IncomingHttpHeaders,
  machineHost: string,
  access: MachineAccess,
  proof: Proof | null,
): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(incoming))
    if (value !== undefined && !NEVER_PASSED.has(name)) headers[name] = value
  headers.host = machineHost
  // The machine checks Origin against its own Host, as this server just did against ours.
  if (incoming.origin !== undefined) headers.origin = `http://${machineHost}`
  if (proof === "key") headers["x-qualitylayer-token"] = access.key
  if (proof === "paired") headers.cookie = access.cookie.keyPaired
  if (proof === "plain") headers.cookie = access.cookie.plain
  return headers
}

/** Only this computer's page may frame a machine's page: the rule is added to every page passed back. */
function framedBy(policy: string | null, port: number): string {
  const kept = (policy ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.toLowerCase().startsWith("frame-ancestors"))
  kept.push(`frame-ancestors http://127.0.0.1:${port} http://localhost:${port}`)
  return kept.join("; ")
}

/** A machine's answer as the browser gets it. */
export function answerHeaders(incoming: IncomingHttpHeaders, port: number): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {}
  // A machine's cookie belongs to this server's memory, never to the browser.
  for (const [name, value] of Object.entries(incoming))
    if (value !== undefined && name !== "set-cookie") headers[name] = value
  if (String(incoming["content-type"] ?? "").startsWith("text/html"))
    headers["content-security-policy"] = framedBy(
      headerValue(incoming["content-security-policy"]),
      port,
    )
  return headers
}
