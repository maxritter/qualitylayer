import { closeSync, constants, lstatSync, openSync, readSync } from "node:fs"

export type StreamEvent = {
  type:
    | "task-changed"
    | "gate-opened"
    | "session-heartbeat"
    | "hello"
    /** The desktop shell wrote update.json: a check ended, a download finished, an install began. */
    | "update-changed"
    /** An agent's hook left a sign of life (core/live): at most one every few seconds. */
    | "live-changed"
    /** An artifact's page, `artifact show`'s note or an artifact's picture changed: the Artifacts tab reads again. */
    | "artifact-changed"
    | "run-changed"
    /** An agent changed a factory's draft: its drawing reads the draft again. */
    | "factory-draft-changed"
    /** The run host recorded what a finished turn changed (`runs/<id>/turn-snapshots.json`): the Conversation reads it. */
    | "turn-recorded"
    | "memory-changed"
    | "usage-changed"
    /** A bounded aggregate snapshot changed; all readers refresh from the actual watched root. */
    | "publication-changed"
    /** A machine was added, renamed or removed, or its connection changed state: pages read the list again. */
    | "machines-changed"
    /** A key was activated or the licence was checked on request: pages read it again, and boards go on. */
    | "licence-changed"
    /** `automations.json` or the delivery log changed (the command line, a delivery's result): Settings › Automations reads again. */
    | "automations-changed"
  path?: string
  revision?: number
}

/**
 * An artifact's file (any file of an artifact that is a folder, in a task's plan folder or the project's
 * `docs/artifacts/`), `artifact show`'s note or an artifact's picture.
 */
const ARTIFACT_FILES =
  /[\\/](?:artifacts|design|docs[\\/](?:artifacts|designs))[\\/][a-z0-9][a-z0-9-]*\.html$|[\\/]docs[\\/](?:plans[\\/][^\\/]+[\\/](?:artifacts|design)|artifacts|designs)[\\/][a-z0-9][a-z0-9-]*[\\/][^\\/]+(?:[\\/].+)?$|[\\/]artifacts[\\/](?:shown\.json|thumbs[\\/][0-9a-f]+\.png)$/

type Client<E> = (event: E) => void

/** The pages holding an event stream. The main stream carries `StreamEvent`; setup has its own. */
export class Hub<E extends { type: string } = StreamEvent> {
  private clients = new Set<Client<E>>()
  private observers = new Set<Client<E>>()
  private endings = new Map<Client<E>, () => void>()
  lastActivity = Date.now()

  subscribe(client: Client<E>, end?: () => void): () => void {
    this.clients.add(client)
    if (end !== undefined) this.endings.set(client, end)
    this.lastActivity = Date.now()
    return () => {
      this.clients.delete(client)
      this.endings.delete(client)
      this.lastActivity = Date.now()
    }
  }

  get size(): number {
    return this.clients.size
  }

  /** Server-side work hears file changes without counting as an open App window. */
  observe(client: Client<E>): () => void {
    this.observers.add(client)
    return () => {
      this.observers.delete(client)
    }
  }

  publish(event: E): void {
    this.publishClients(event)
    this.notifyObservers(event)
  }

  /** Watchers already notified server observers before pacing the page's delivery. */
  publishClients(event: E): void {
    for (const client of this.clients) client(event)
  }

  /** File-sensitive server work needs every path, even when the App's events are batched. */
  notifyObservers(event: E): void {
    for (const observer of this.observers) observer(event)
  }

  /** Finish HTTP streams before stopping the server, so a restart never truncates their bodies. */
  close(): void {
    for (const end of this.endings.values()) end()
    this.endings.clear()
    this.clients.clear()
  }
}

/** The live status's files: every tool call writes one, so the page hears of them in a slower beat. */
export const LIVE_FILES = /[\\/]tasks[\\/][^\\/]+[\\/]live[\\/]/
/**
 * A permission request an agent's hook left for the Conversation view, its beat or its answer. The
 * waiting hook writes its beat every few seconds, so a visible view hears it and reads: a read is what
 * renews the view's lease (core/conversation/approvals.ts).
 */
export const APPROVAL_FILES =
  /[\\/](?:approvals|pickers)[\\/][^\\/]+[\\/](?:pending|beats|decisions)[\\/][^\\/]+\.json$/
/** How often at most the page hears that an agent showed a sign of life. */
export const LIVE_EVENT_MS = 3_000
/** A first change reaches the page this soon: editors and the CLI write in bursts. */
export const FIRST_EVENT_MS = 120
/**
 * While files keep changing, the page hears of them at most this often. Each event makes the page
 * read the list and the open task again; an agent at work writes several files a second, and pages
 * that read again at that pace kept the server's core busy for as long as the agent worked.
 */
export const PAGE_EVENT_GAP_MS = 1_000
/**
 * macOS can hold a native file event back for seconds when the system is busy, so the memory catalog's
 * header is also read this often. Only that one file is read, and only its first 100 bytes.
 */
export const MEMORY_CHECK_MS = 500

export const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

export function catalogFingerprint(file: string): string | null {
  let descriptor: number | undefined
  try {
    const entry = lstatSync(file)
    if (!entry.isFile() || entry.size < 100) return null
    descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    const header = Buffer.alloc(100)
    if (readSync(descriptor, header, 0, header.length, 0) !== header.length) return null
    if (header.subarray(0, 16).toString() !== "SQLite format 3\0") return null
    // File identity plus the header, which holds the commit counter: a new revision or a replaced file.
    return `${entry.dev}:${entry.ino}:${entry.size}:${header.toString("hex")}`
  } catch {
    return null
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}

/** The automations file and the delivery log, and nothing in `automations/queue/`: that changes with every task event. */
const AUTOMATIONS_FILES = /[\\/]automations\.json$|[\\/]automations[\\/]deliveries\.ndjson$/

const CLASSIFY_RULES: Array<[RegExp, StreamEvent["type"]]> = [
  [/[\\/]projects[\\/][^\\/]+[\\/]factory-drafts[\\/]/, "factory-draft-changed"],
  [/[\\/]memory[\\/]catalog\.sqlite$/, "memory-changed"],
  [AUTOMATIONS_FILES, "automations-changed"],
  [/[\\/]runs[\\/][^\\/]+[\\/](?:host|run|events|request-state)\.(?:json|jsonl)$/, "run-changed"],
  [/[\\/]runs[\\/][^\\/]+[\\/]turn-snapshots\.json$/, "turn-recorded"],
  [/[\\/]\.qualitylayer[\\/]artifacts[\\/]/, "artifact-changed"],
  [/[\\/]tasks[\\/][^\\/]+[\\/]comments\.json$/, "artifact-changed"],
  [/[\\/]artifact-review[\\/]comments\.json$/, "artifact-changed"],
  [ARTIFACT_FILES, "artifact-changed"],
  [APPROVAL_FILES, "live-changed"],
  [LIVE_FILES, "live-changed"],
  [/[\\/]question-heartbeat$/, "live-changed"],
  [/gate\.json$/, "gate-opened"],
  [/session\.json$/, "session-heartbeat"],
]

export function classify(path: string): StreamEvent["type"] {
  for (const [pattern, type] of CLASSIFY_RULES) {
    if (pattern.test(path)) return type
  }
  return "task-changed"
}
