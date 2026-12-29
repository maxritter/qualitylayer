import { randomBytes } from "node:crypto"
import type { RunRecord } from "../run/contracts.ts"
import type { RecordLocation } from "./locate.ts"
import type { NativeRun } from "./service.ts"
import {
  CONVERSATION_LIMITS,
  type ConversationAttachmentSource,
  type ConversationEvent,
  type ConversationSnapshot,
  type ConversationUsage,
  type ConversationWorker,
} from "./types.ts"

/** A run nobody has read for this long loses its cache; a stopped run's goes sooner, it is rebuilt on demand. */
export const IDLE_MS = 10 * 60_000
export const STOPPED_IDLE_MS = 30_000
/** Runs kept at once; the least recently read go first, stopped ones before running ones. */
export const MAX_ENTRIES = 8
export const CONVERSATION_EVENT_BYTES = 16 * 1024 * 1024
export const CONVERSATION_CACHE_BYTES = 64 * 1024 * 1024

export type StoredEvent = { event: ConversationEvent; seq: number; bytes: number }

export type CacheEntry = {
  imageSources: Map<string, ConversationAttachmentSource>
  question: ConversationSnapshot["question"]
  checklist: ConversationSnapshot["checklist"]
  generation: number
  session?: string
  epoch: string
  location: RecordLocation | null
  nextLocateAt: number
  ino?: number
  position: number
  tail: Buffer
  hasMore: boolean
  carry: Buffer
  skipping: boolean
  state: unknown
  since?: number
  lastDatabaseAt: number
  events: Map<string, StoredEvent>
  eventBytes: number
  seq: number
  truncated: boolean
  usage?: ConversationUsage
  nativeState?: "working" | "idle"
  source: ConversationSnapshot["source"]
  lastRead: number
  finished: boolean
  workers?: ConversationWorker[]
  workersIncomplete?: boolean
  children: Map<string, CacheEntry>
  activity?: string
  latestAt?: string
  readBytes: number
}

export const conversationCache = new Map<string, CacheEntry>()
export const workerConversationCache = new Map<string, CacheEntry>()

export function clearConversationCache(): void {
  conversationCache.clear()
  workerConversationCache.clear()
}

export function clearWorkerConversationCache(runId: string): void {
  for (const key of workerConversationCache.keys())
    if (key.startsWith(`${runId}:`)) workerConversationCache.delete(key)
}

export function cachedEvents(run: NativeRun): ConversationEvent[] {
  const entry = conversationCache.get(`${run.id}:${run.generation}`)
  return entry ? [...entry.events.values()].map((stored) => stored.event) : []
}

const newEpoch = () => randomBytes(4).toString("hex")

export function freshEntry(generation: number, now: number): CacheEntry {
  return {
    imageSources: new Map(),
    question: null,
    checklist: null,
    generation,
    epoch: newEpoch(),
    location: null,
    nextLocateAt: 0,
    position: 0,
    tail: Buffer.alloc(0),
    hasMore: false,
    carry: Buffer.alloc(0),
    skipping: false,
    state: undefined,
    lastDatabaseAt: 0,
    events: new Map(),
    eventBytes: 0,
    seq: 0,
    truncated: false,
    source: "none",
    lastRead: now,
    finished: false,
    children: new Map(),
    readBytes: 0,
  }
}

export function restartEntry(entry: CacheEntry): CacheEntry {
  const next = freshEntry(entry.generation, entry.lastRead)
  next.location = entry.location
  next.source = entry.source
  next.session = entry.session
  return next
}

function recordActivity(entry: CacheEntry, event: ConversationEvent): void {
  if (event.at) entry.latestAt = event.at
  if (event.kind === "tool")
    entry.activity = `${event.name}${event.target ? `: ${event.target}` : ""}`
  else if (event.kind === "thinking") entry.activity = "Thinking"
}

export function storeEvents(
  entry: CacheEntry,
  events: ConversationEvent[],
  retainEvents = true,
): void {
  for (const event of events) {
    recordActivity(entry, event)
    if (!retainEvents) continue
    const known = entry.events.get(event.id)
    const text = JSON.stringify(event)
    if (known && JSON.stringify(known.event) === text) continue
    const bytes = text.length * 2
    entry.eventBytes += bytes - (known?.bytes ?? 0)
    entry.events.set(event.id, { event, seq: ++entry.seq, bytes })
  }
  for (const id of entry.events.keys()) {
    if (
      entry.events.size <= CONVERSATION_LIMITS.events &&
      entry.eventBytes <= CONVERSATION_EVENT_BYTES
    )
      break
    entry.eventBytes -= entry.events.get(id)?.bytes ?? 0
    entry.events.delete(id)
    entry.truncated = true
  }
}

export function cursorOf(run: RunRecord, entry: CacheEntry): string {
  return `${run.generation}.${entry.epoch}.${entry.seq}`
}

export function continues(after: string | undefined, cursor: string): boolean {
  const [generation, epoch, seq] = (after ?? "").split(".")
  const [currentGeneration, currentEpoch, current] = cursor.split(".")
  if (generation !== currentGeneration || epoch !== currentEpoch) return false
  const number = Number(seq)
  return Number.isInteger(number) && number >= 0 && number <= Number(current)
}

export function sequenceOf(
  run: RunRecord,
  entry: CacheEntry,
  after: string | undefined,
): number | null {
  return continues(after, cursorOf(run, entry)) ? Number((after ?? "").split(".")[2]) : null
}

const entryBytes = (entry: CacheEntry): number =>
  entry.eventBytes +
  Buffer.byteLength(JSON.stringify({ question: entry.question, checklist: entry.checklist })) +
  entry.carry.byteLength +
  [...entry.children.values()].reduce((sum, child) => sum + entryBytes(child), 0)

export const conversationCacheBytes = (): number =>
  [...conversationCache.values(), ...workerConversationCache.values()].reduce(
    (sum, entry) => sum + entryBytes(entry),
    0,
  )

const compareEviction = (a: [string, CacheEntry], b: [string, CacheEntry]): number =>
  Number(b[1].finished) - Number(a[1].finished) || a[1].lastRead - b[1].lastRead

function evictIdle(map: Map<string, CacheEntry>, now: number): void {
  for (const [key, entry] of map) {
    if (now - entry.lastRead > (entry.finished ? STOPPED_IDLE_MS : IDLE_MS)) map.delete(key)
  }
}

function evictOverLimit(
  map: Map<string, CacheEntry>,
  compare: (a: [string, CacheEntry], b: [string, CacheEntry]) => number,
): void {
  while (map.size > MAX_ENTRIES) {
    const oldest = [...map.entries()].sort(compare)[0]
    if (!oldest) break
    map.delete(oldest[0])
  }
}

export function sweepCaches(now: number): void {
  evictIdle(conversationCache, now)
  evictOverLimit(conversationCache, compareEviction)
  evictIdle(workerConversationCache, now)
  evictOverLimit(workerConversationCache, (a, b) => a[1].lastRead - b[1].lastRead)
  while (conversationCacheBytes() > CONVERSATION_CACHE_BYTES) {
    const oldest = [...conversationCache, ...workerConversationCache].sort(compareEviction)[0]
    if (!oldest) break
    if (conversationCache.get(oldest[0]) === oldest[1]) conversationCache.delete(oldest[0])
    else workerConversationCache.delete(oldest[0])
  }
}
