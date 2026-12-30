import { type LastingArtifact, lastingDoc } from "../../core/artifact/format.ts"
import { withoutDetails } from "../../core/artifact/format-head.ts"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import { withoutBridge } from "../../server/artifact-bridge.ts"
import type { ArtifactWhere } from "../api.ts"
import { sourceRevision } from "../quick-ask/store.ts"

export type VisitSnapshot = {
  identity: string
  ordinal: number
  source?: string
  html?: string
}

type VisitRecord = {
  at: number
  current: VisitSnapshot
  previous?: VisitSnapshot
}

const MAX_PAGE_CHARS = 1_000_000
const MAX_PAGES = 20
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const STORE = "pages"
const fallback = new Map<string, VisitRecord>()
let opening: Promise<IDBDatabase> | undefined
let pending: Promise<unknown> = Promise.resolve()

const failed = (error: DOMException | null): Error =>
  error ?? new Error("Artifact visit storage stopped.")

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("qualitylayer-artifact-visits", 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex("at", "at")
    request.onerror = () => reject(failed(request.error))
    request.onblocked = () => reject(new Error("Artifact visit storage is blocked."))
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        opening = undefined
      }
      resolve(db)
    }
  })
  return opening
}

function afterVisit(old: VisitRecord | undefined, seen: VisitSnapshot, at: number): VisitRecord {
  if (old && old.at > at) return old
  if (old?.current.identity === seen.identity) return { ...old, at }
  const current = { ...seen, ordinal: (old?.current.ordinal ?? 0) + 1 }
  return { at, current, ...(old ? { previous: old.current } : {}) }
}

function trim(store: IDBObjectStore, since: number) {
  const count = store.count()
  count.onsuccess = () => {
    let extra = Math.max(0, count.result - MAX_PAGES)
    const request = store.index("at").openKeyCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor || (extra === 0 && Number(cursor.key) >= since)) return
      store.delete(cursor.primaryKey)
      extra = Math.max(0, extra - 1)
      cursor.continue()
    }
  }
}

async function persist(key: string, seen: VisitSnapshot, at: number): Promise<VisitRecord> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite")
    const store = tx.objectStore(STORE)
    const get = store.get(key)
    let result: VisitRecord
    get.onsuccess = () => {
      const old = get.result as VisitRecord | undefined
      result = afterVisit(old && old.at >= at - MAX_AGE_MS ? old : undefined, seen, at)
      store.put(result, key)
      trim(store, at - MAX_AGE_MS)
    }
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failed(tx.error))
  })
}

function memoryVisit(key: string, seen: VisitSnapshot, at: number): VisitRecord {
  const old = fallback.get(key)
  const record = afterVisit(old && old.at >= at - MAX_AGE_MS ? old : undefined, seen, at)
  fallback.delete(key)
  fallback.set(key, record)
  for (const [page, saved] of fallback)
    if (fallback.size > 4 || saved.at < at - MAX_AGE_MS) fallback.delete(page)
  return record
}

export const packedVisit = (html: string): string => withoutBridge(html)
/** Two versions that look the same are one visit: a change note or a rename is no new one. */
export const visitIdentity = (packed: string): Promise<string> =>
  sourceRevision(withoutDetails(packed))

/** A single transaction replaces the previous observation when the content changes. */
export function rememberVisit(key: string, html: string): Promise<VisitRecord | undefined> {
  const at = Date.now()
  const next = pending.then(async () => {
    const packed = packedVisit(html)
    const identity = await visitIdentity(packed)
    const source = shownArtifactRevision(html)
    const seen: VisitSnapshot = {
      identity,
      ordinal: 0,
      ...(source ? { source } : {}),
      ...(packed.length <= MAX_PAGE_CHARS ? { html: packed } : {}),
    }
    const record = await persist(key, seen, at).catch(() => memoryVisit(key, seen, at))
    return record.current.identity === identity ? record : undefined
  })
  pending = next.catch(() => undefined)
  return next
}

export const visitKey = ({ scope, id }: ArtifactWhere, file = ""): string =>
  JSON.stringify([scope, id, file])

/** Forget a page, a folder, or every page in an archived or deleted task. */
export function forgetArtifactVisits(where: ArtifactWhere, file?: string, folder = false): void {
  const match = visitMatcher(where, file, folder)
  pending = pending
    .then(async () => {
      for (const key of fallback.keys()) if (match(key)) fallback.delete(key)
      const db = await open()
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite")
        const store = tx.objectStore(STORE)
        const request = store.openKeyCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          if (match(cursor.key)) store.delete(cursor.key)
          cursor.continue()
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(failed(tx.error))
      })
    })
    .catch(() => undefined)
}

/** A Library folder may point outside its registered authoring directory. */
export function forgetLibraryVisits(
  owner: string,
  { name, folder }: Pick<LastingArtifact, "name" | "folder">,
): void {
  const where = { scope: "project", id: owner } as const
  forgetArtifactVisits(where, folder, true)
  const registered = lastingDoc(name, "").slice(0, -1)
  if (registered !== folder) forgetArtifactVisits(where, registered, true)
}

function visitMatcher(where: ArtifactWhere, file: string | undefined, folder: boolean) {
  if (file === undefined) {
    const prefix = `${JSON.stringify([where.scope, where.id]).slice(0, -1)},`
    return (key: IDBValidKey) => typeof key === "string" && key.startsWith(prefix)
  }
  const exact = visitKey(where, file)
  const nested = `${exact.slice(0, -2)}/`
  return (key: IDBValidKey) =>
    key === exact || (folder && typeof key === "string" && key.startsWith(nested))
}
