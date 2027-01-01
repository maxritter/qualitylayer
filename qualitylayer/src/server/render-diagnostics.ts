import type { PageCut } from "../core/artifact/page-cut.ts"

export type ShotSpec = {
  /** File export prints the ready page instead of taking a screenshot. */
  format?: "pdf"
  imagePages?: boolean
  /** Exports refuse a truncated page; ordinary thumbnails retain their height cap. */
  refuseClipped?: boolean
  query?: string
  /** The page's width in CSS pixels; the artifact's own width when it names one, else 1280. */
  width: number
  theme: "light" | "dark"
  /** Only this part: a section's id or its `data-screen-label`. */
  section?: string
  /** The declared state to show; without one the section's own, else the page's first. */
  state?: string
  /** A picture of the top of the page only, this tall (a thumbnail); otherwise the whole page. */
  height?: number
  /** Below 1 draws a smaller picture (a thumbnail). */
  scale?: number
  /** Sharing refuses an empty script mount; this is readiness, not visual approval. */
  requireVisibleContent?: boolean
  /** The visible DOM used for the same picture, for a Terminal mode text sketch. */
  onRendered?: (html: string) => void
  /** Whether the visible DOM alone is enough; then no picture is taken and the result is empty. */
  textEnough?: (html: string) => boolean
  /** What the page reported while it was drawn; called once per shot, also when the shot fails. */
  onDiagnostics?: (found: ShotDiagnostics) => void
  /** After the picture, ask the page once whether it still answers, and whether it grows with its window (needs `onDiagnostics`). */
  probeResponsive?: boolean
  /** After the picture, look whether the page shows anything (needs `onDiagnostics`). */
  probeBlank?: boolean
  /** After the picture, look for words and diagrams a box cuts off, on every side of a switch, and for a page wider than its window (needs `onDiagnostics`). */
  probeCuts?: boolean
}

export type UrlShotSpec = ShotSpec & {
  waitFor?: string
  crop?: string
  /** Selectors clicked in order once the page is loaded: how a dialog or another state is reached. */
  clicks?: string[]
  timeoutMs?: number
}

/**
 * Runtime errors the page raised and URLs the no-network policy refused, as one shot saw them;
 * `unresponsive` when the page's scripts no longer let it answer after the picture.
 */
export type ShotDiagnostics = {
  errors: string[]
  blocked: string[]
  unresponsive?: true
  /** The page is light although it was drawn in the dark theme (only with `probeResponsive`). */
  staysLight?: true
  /** The page shows nothing (only with `probeBlank`): why, or "" when it cannot be told. */
  blank?: string
  /** What the page's boxes cut off (only with `probeCuts`). */
  cuts?: PageCut[]
  /** How wide the page is where its window is narrower (only with `probeCuts`). */
  wide?: number
  /** The page's height in its window and in one twice as tall, where it grew by more (only with `probeResponsive`). */
  grows?: [height: number, inTwice: number]
  clipped?: { pageHeight: number; capturedHeight: number }
}

export type PageEvent = { method: string; params: Record<string, unknown> }

/** At most this many entries of each diagnostics list, each at most this long. */
const DIAGNOSTICS_KEPT = 50
const DIAGNOSTIC_CHARS = 500

type Sink = {
  note(text: string): void
  block(url: string): void
  requested: Map<string, string>
}

function handleExceptionEvent(params: Record<string, unknown>, sink: Sink): void {
  const details = (params.exceptionDetails ?? {}) as {
    text?: string
    lineNumber?: number
    exception?: { description?: string; value?: unknown }
  }
  const text =
    details.exception?.description?.split("\n")[0] ??
    (details.exception?.value !== undefined ? String(details.exception.value) : undefined) ??
    details.text ??
    "exception"
  const suffix = typeof details.lineNumber === "number" ? ` (line ${details.lineNumber + 1})` : ""
  sink.note(`${text}${suffix}`)
}

function handleConsoleEvent(params: Record<string, unknown>, sink: Sink): void {
  if (params.type !== "error" && params.type !== "assert") return
  const args = (params.args ?? []) as { value?: unknown; description?: string }[]
  const text = args
    .map((arg) => (arg.value !== undefined ? String(arg.value) : (arg.description ?? "")))
    .join(" ")
  sink.note(`console.${String(params.type)}: ${text}`.trim())
}

function handleLogEntry(params: Record<string, unknown>, sink: Sink): void {
  const entry = (params.entry ?? {}) as {
    level?: string
    source?: string
    text?: string
    url?: string
    lineNumber?: number
  }
  // The console API arrives through Runtime; a request the policy refused is `blocked`, not an error.
  const text = entry.text ?? ""
  if (entry.level !== "error" || entry.source === "console-api") return
  if (/ERR_BLOCKED_BY_CLIENT/.test(text)) {
    sink.block(entry.url ?? "")
    return
  }
  // The page's Content Security Policy refusing a request: one entry names it, the next repeats it.
  if (entry.source === "security" && /Content Security Policy/.test(text)) {
    sink.block(text.match(/'(\w+:[^']+)'/)?.[1] ?? text)
    return
  }
  if (/Refused to \w+ because it violates the document's Content Security Policy/.test(text)) return
  const line = typeof entry.lineNumber === "number" ? `:${entry.lineNumber + 1}` : ""
  const loc = entry.url ? ` (${entry.url}${line})` : ""
  sink.note(`${entry.text ?? "error"}${loc}`)
}

function handleNetworkEvent(method: string, params: Record<string, unknown>, sink: Sink): void {
  if (method === "QL.blocked") {
    sink.block(String(params.url ?? ""))
    return
  }
  if (method === "Network.requestWillBeSent") {
    const url = (params.request as { url?: string } | undefined)?.url ?? ""
    if (/^(https?|wss?):/.test(url) && sink.requested.size < 500)
      sink.requested.set(String(params.requestId), url)
    return
  }
  if (method === "Network.loadingFailed" && params.blockedReason !== undefined)
    sink.block(sink.requested.get(String(params.requestId)) ?? "")
}

/** Collects a session's errors and blocked requests from its DevTools events. */
export function diagnosticsCollector() {
  const errors: string[] = []
  const blocked = new Set<string>()
  const seen: Omit<ShotDiagnostics, "errors" | "blocked"> = {}
  const clip = (text: string) => text.slice(0, DIAGNOSTIC_CHARS)
  const sink: Sink = {
    requested: new Map<string, string>(),
    note: (text) => {
      if (errors.length < DIAGNOSTICS_KEPT) errors.push(clip(text))
    },
    block: (url) => {
      if (url !== "" && blocked.size < DIAGNOSTICS_KEPT) blocked.add(clip(url))
    },
  }
  const handle = ({ method, params }: PageEvent) => {
    if (method === "Runtime.exceptionThrown") handleExceptionEvent(params, sink)
    else if (method === "Runtime.consoleAPICalled") handleConsoleEvent(params, sink)
    else if (method === "Log.entryAdded") handleLogEntry(params, sink)
    else handleNetworkEvent(method, params, sink)
  }
  return {
    handle,
    /** What was found on the page after its picture. */
    mark: (found: typeof seen) => {
      Object.assign(seen, found)
    },
    result: (): ShotDiagnostics => ({ errors, blocked: [...blocked], ...seen }),
  }
}
