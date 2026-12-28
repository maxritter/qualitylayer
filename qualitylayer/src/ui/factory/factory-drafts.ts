// The person's own unsaved edits of factory.yaml, keyed by checkout and factory. They live outside
// the Studio component and in this browser's storage, so neither leaving Factories nor a reload
// drops them: the factory opens with its Unsaved mark again.
import { store, stored } from "../prefs.ts"

export type FactoryDraft = {
  content: string
  /** Digest of the file the draft was started from; a save sends it as the expected digest. */
  baseDigest: string | null
}

const KEY = "qualitylayer-factory-drafts"

type Drafts = ReadonlyMap<string, FactoryDraft>

function read(text: string): Drafts {
  try {
    return new Map(Object.entries(JSON.parse(text) as Record<string, FactoryDraft>))
  } catch {
    return new Map()
  }
}

/** The drafts as last read, and the stored text they stand for. */
let known: { text: string; drafts: Drafts } = { text: "{}", drafts: new Map() }
/** The words this window wrote itself, by draft. */
const mine = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

/** The drafts as they are stored now: the App can be open in another window, which writes them too. */
function current(): Drafts {
  const text = stored(KEY, "{}")
  if (text !== known.text) known = { text, drafts: read(text) }
  return known.drafts
}

export function draftKey(projectId: string, checkoutId: string, factoryId: string): string {
  return `${projectId}::${checkoutId}::${factoryId}`
}

function tell() {
  version += 1
  for (const listener of listeners) listener()
}

function write(drafts: Drafts) {
  store(KEY, JSON.stringify(Object.fromEntries(drafts)))
  // Where storage is blocked it still says the old text, and this window remembers the drafts itself.
  known = { text: stored(KEY, "{}"), drafts }
  tell()
}

export function getDraft(key: string): FactoryDraft | undefined {
  return current().get(key)
}

export function setDraft(key: string, draft: FactoryDraft): void {
  mine.set(key, draft.content)
  write(new Map(current()).set(key, draft))
}

/** Takes these words away; others that are stored by now, e.g. from another window, stay. */
export function clearDraft(key: string, words: string): void {
  if (getDraft(key)?.content !== words) return
  const left = new Map(current())
  left.delete(key)
  mine.delete(key)
  write(left)
}

/** Whether the stored words are neither the ones shown here nor this window's own. */
export function isOvertaken(key: string, shown: string | undefined): boolean {
  const words = getDraft(key)?.content
  return words !== undefined && words !== shown && words !== mine.get(key)
}

/**
 * After a save: what was sent is no draft any more; what this window wrote meanwhile stays, on the file
 * just written. Another window's words keep the file they were made from, so its save compares them.
 */
export function settleDraft(key: string, sent: string, digest: string | null): void {
  const now = getDraft(key)
  if (now?.content === sent) clearDraft(key, sent)
  else if (now && now.content === mine.get(key))
    setDraft(key, { content: now.content, baseDigest: digest })
}

/** Factory IDs with an unsaved draft in this project and checkout. */
export function draftedFactoryIds(projectId: string, checkoutId: string): ReadonlySet<string> {
  const prefix = `${projectId}::${checkoutId}::`
  const ids = new Set<string>()
  for (const key of current().keys()) if (key.startsWith(prefix)) ids.add(key.slice(prefix.length))
  return ids
}

/** Another window wrote: the browser tells every window but that one. */
function heard({ key }: StorageEvent) {
  if (key === KEY || key === null) tell()
}

export function subscribeDrafts(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", heard)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener("storage", heard)
  }
}

export function draftsVersion(): number {
  return version
}

/** For tests: forget every draft. */
export function resetDrafts(): void {
  mine.clear()
  write(new Map())
}
