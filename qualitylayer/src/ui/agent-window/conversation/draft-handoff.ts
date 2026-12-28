import { letGo } from "../../quick-ask/received.ts"
import { store } from "../../stored-files.ts"
import { pruneAwaiting } from "./awaiting.ts"
import { type MessageDraft, sameDraftContent } from "./context-draft.ts"
import { all, DRAFT_BUDGET, fits, type RetainedDrafts, usage } from "./draft-budget.ts"

export { DRAFT_BUDGET, type RetainedDrafts, type RetainedQueue } from "./draft-budget.ts"

const drafts = new Map<string, RetainedDrafts>()
const reservations = new Set<string>()
export const STORED = "qualitylayer-drafts:"
const RESERVED = "handoff:"
const receivers = new Map<string, Set<(entry: RetainedDrafts) => void>>()
const budgetListeners = new Set<() => void>()
function merged(before: RetainedDrafts | undefined, incoming: RetainedDrafts): RetainedDrafts {
  const values: MessageDraft[] = []
  for (const draft of [...(before ? all(before) : []), ...all(incoming)])
    if (!values.some((value) => sameDraftContent(value, draft))) values.push(draft)
  return { current: values[0] ?? incoming.current, previous: values.slice(1) }
}
/** What was typed for a run outlives loading the App again. */
function keep(run: string) {
  if (!run.startsWith(RESERVED)) store(`${STORED}${run}`, drafts.get(run))
}
let notifying = false
function changed() {
  if (notifying) return
  notifying = true
  queueMicrotask(() => {
    notifying = false
    for (const listener of budgetListeners) listener()
  })
}
/** A refused retention never evicts another person's unsent text or File references. */
export function retainDrafts(run: string, entry: RetainedDrafts): boolean {
  if (all(entry).length > DRAFT_BUDGET.drafts || all(entry).some((draft) => draft.files.length > 6))
    return false
  const existing = drafts.get(run)
  if (existing === entry) return true
  const next = new Map(drafts)
  if (all(entry).length || reservations.has(run)) next.set(run, entry)
  else next.delete(run)
  if (!fits(usage(next))) return false
  const before = usage(drafts),
    after = usage(next)
  drafts.clear()
  for (const [key, value] of next) drafts.set(key, value)
  keep(run)
  if (
    after.sessions < before.sessions ||
    after.drafts < before.drafts ||
    after.textBytes < before.textBytes ||
    after.fileBytes < before.fileBytes
  )
    changed()
  return true
}
/** Changes them under whoever shows them. */
export function changeDrafts(run: string, entry: RetainedDrafts): boolean {
  if (!retainDrafts(run, entry)) return false
  for (const receive of receivers.get(run) ?? []) receive(entry)
  return true
}
export const allDrafts = (): [string, RetainedDrafts][] => [...drafts]
export const retainedDrafts = (run: string) => drafts.get(run)
export function pruneDrafts(inventory: ReadonlySet<string>): void {
  // The messages typed into an agent's window that its record does not show yet go with the run too.
  pruneAwaiting(inventory)
  let removed = false
  for (const key of drafts.keys())
    if (!reservations.has(key) && !inventory.has(key)) {
      letGo(drafts.get(key)?.queue?.items)
      drafts.delete(key)
      keep(key)
      removed = true
    }
  if (removed) changed()
}
export function onDraftBudget(listener: () => void): () => void {
  budgetListeners.add(listener)
  return () => {
    budgetListeners.delete(listener)
  }
}
/** Reserve the future destination before any native Stop; no bytes are uploaded or serialized. */
export function reserveDraftHandoff(entry: RetainedDrafts): string | undefined {
  const token = `${RESERVED}${crypto.randomUUID()}`
  const next = new Map(drafts)
  next.set(token, entry)
  if (!fits(usage(next))) return undefined
  reservations.add(token)
  drafts.set(token, entry)
  return token
}
export function releaseDraftHandoff(token: string): void {
  if (!reservations.delete(token)) return
  drafts.delete(token)
  changed()
}
export function completeDraftHandoff(
  token: string,
  run: string,
  entry: RetainedDrafts,
  preferIncoming = false,
): void {
  if (!reservations.has(token))
    throw new Error("The draft handoff reservation expired. The previous draft is kept.")
  const next = new Map(drafts)
  next.delete(token)
  const before = next.get(run)
  const combined = preferIncoming && before ? prependDrafts(before, entry) : merged(before, entry)
  if (all(combined).length) next.set(run, combined)
  else next.delete(run)
  if (!fits(usage(next)))
    throw new Error("The draft cache is full. The previous draft is kept in its open session.")
  reservations.delete(token)
  drafts.clear()
  for (const [key, value] of next) drafts.set(key, value)
  keep(run)
  for (const receive of receivers.get(run) ?? []) receive(combined)
  changed()
}
export function onDraftHandoff(run: string, receive: (entry: RetainedDrafts) => void): () => void {
  const set = receivers.get(run) ?? new Set()
  set.add(receive)
  receivers.set(run, set)
  return () => {
    set.delete(receive)
    if (!set.size && receivers.get(run) === set) receivers.delete(run)
  }
}
export function mergeDrafts(before: RetainedDrafts, incoming: RetainedDrafts) {
  return merged(before, incoming)
}
/** New context takes the composer; earlier input and the live session's transport queue stay kept. */
export function prependDrafts(before: RetainedDrafts, incoming: RetainedDrafts): RetainedDrafts {
  const combined = merged(incoming, { current: before.current, previous: before.previous })
  return { ...combined, queue: before.queue }
}
export const draftBudgetUsage = () => usage(drafts)
