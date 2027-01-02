import { edit } from "./card-edit.ts"
import { getCard, required, validateLabel, validatePriority } from "./card-input.ts"
import { answerCard, mergeCard, sortCard } from "./card-sort.ts"
import { Conflict, type Ledger, record } from "./store.ts"
import type { BoardAction, BoardCard } from "./types.ts"

const TIER_NAMES = { high: "High", normal: "Normal", low: "Low" } as const
const VERBS: Record<string, string> = {
  create: "Created",
  edit: "Updated",
  start: "Scheduled",
  archive: "Archived",
  restore: "Restored",
  withdraw: "Returned to Ideas",
  retry: "Retried",
  link: "Linked context to",
  unlink: "Removed context from",
  reorder: "Reordered",
  sort: "Sorted",
  answer: "Answered",
  merge: "Merged",
}

function move(db: Ledger, c: BoardCard, index?: number) {
  db.cards = db.cards.filter((x) => x !== c)
  const peers = db.cards.filter((x) => x.state === c.state)
  if (index !== undefined && (!Number.isSafeInteger(index) || index < 0 || index > peers.length))
    throw Error("Choose a position within the list.")
  const before = peers[index ?? peers.length]
  db.cards.splice(before ? db.cards.indexOf(before) : db.cards.length, 0, c)
}

function restore(_db: Ledger, c: BoardCard) {
  if (c.state !== "archived" || c.task) throw Error("Only archived ideas can be restored here.")
  c.state = "idea"
}

function archive(db: Ledger, c: BoardCard) {
  if (c.task) throw Error("Return the scheduled card to Ideas before archiving.")
  if (db.cards.some((x) => x.dependsOn?.includes(c.id) && x.state !== "archived"))
    throw Error("Remove dependent links first.")
  c.state = "archived"
}

function toIdeas(c: BoardCard) {
  delete c.task
  delete c.stage
  delete c.status
  delete c.remote
  delete c.error
  c.state = "idea"
}

function withdraw(_db: Ledger, c: BoardCard) {
  if (c.state !== "scheduled") throw Error("Only upcoming starts can return to Ideas.")
  toIdeas(c)
}

/** The person dropped a part of a large change: one that has not started leaves the queue. */
export function dropPart(db: Ledger, c: BoardCard, why: string, at: number) {
  c.dropped = why
  const queued = c.state === "scheduled" || c.state === "failed"
  if (queued && !db.claims[c.id]?.attempted) {
    toIdeas(c)
    delete db.claims[c.id]
  }
  record(db, "QualityLayer", `Dropped ${c.id} · ${c.title}`, at, c)
}

function schedule(db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.op === "retry" && c.state !== "failed") throw Error("Only failed starts can be retried.")
  if (db.claims[c.id]?.attempted)
    throw Error("Open the linked task to check its existing session before retrying.")
  c.state = "scheduled"
  delete c.error
  delete c.dropped
}

function rank(_db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.priority !== undefined) c.priority = validatePriority(a.priority)
}

const IN_PLACE = new Set(["create", "link", "unlink", "edit", "sort", "answer"])
const TRANSITIONS = new Map<string, (db: Ledger, c: BoardCard, a: BoardAction) => void>([
  ["restore", restore],
  ["archive", archive],
  ["withdraw", withdraw],
  ["retry", schedule],
  ["start", schedule],
  ["reorder", rank],
  ["merge", mergeCard],
])

export function transition(db: Ledger, c: BoardCard, a: BoardAction) {
  if (IN_PLACE.has(a.op)) return
  TRANSITIONS.get(a.op)?.(db, c, a)
  move(db, c, a.index)
}

/** What an operation changes on the Board itself, with its line in the activity. */
const BOARD_OPS = new Map<string, (db: Ledger, a: BoardAction) => string>([
  ["pause", (db) => setPaused(db, true)],
  ["resume", (db) => setPaused(db, false)],
  [
    "sort-new",
    (db, a) => {
      db.sortNew = a.sortNew === true
      return `Turned sorting new ideas ${db.sortNew ? "on" : "off"}`
    },
  ],
  [
    "issue-label",
    (db, a) => {
      db.issueLabel = validateLabel(a.label ?? null)
      return db.issueLabel
        ? `Issues labelled ${db.issueLabel} become ideas`
        : "Stopped reading issues"
    },
  ],
])

function setPaused(db: Ledger, paused: boolean) {
  db.paused = paused
  return paused ? "Paused new starts" : "Resumed planning"
}

export function newCard(db: Ledger, a: BoardAction, at: number): BoardCard {
  return {
    id: `B-${db.nextCard++}`,
    title: required(a.title, "an outcome", 200),
    priority: "normal",
    agent: "codex",
    context: [],
    state: "idea",
    updated: at,
  }
}

function assertChangeable(db: Ledger, c: BoardCard, a: BoardAction) {
  if (
    (c.task && c.state !== "scheduled" && a.op !== "retry") ||
    (c.state === "archived" && a.op !== "restore")
  )
    throw Error("Open the linked task or restore the idea before editing.")
  const claim = db.claims[c.id]
  const releasingRemote = Boolean(claim?.machine) && (a.op === "withdraw" || a.op === "archive")
  if (claim?.attempted && c.state === "scheduled" && !releasingRemote)
    throw new Conflict("The planner is already starting. Refresh to open the task.")
}

function dropRepeatedRank(db: Ledger, c: BoardCard, a: BoardAction, actor: string, text: string) {
  // Ranking one card in several moves is one change: the newest reorder replaces the last one.
  const last = db.activity[0]
  if (a.op === "reorder" && last?.text === text && last.actor === actor && last.card === c.id)
    db.activity.shift()
}

export function apply(db: Ledger, a: BoardAction, actor: string, at: number) {
  if (a.op === "create" && a.id) throw Error("Use edit to change an existing idea.")
  const wide = BOARD_OPS.get(a.op)
  if (wide) return record(db, actor, wide(db, a), at)
  if (!IN_PLACE.has(a.op) && !TRANSITIONS.has(a.op))
    throw Error("Unknown board operation. Run qualitylayer board --help.")
  const fresh = !a.id && ["create", "start"].includes(a.op)
  const c = fresh ? newCard(db, a, at) : getCard(db, a.id)
  assertChangeable(db, c, a)
  if (fresh) db.cards.push(c)
  if (!["restore", "archive", "retry", "reorder", "withdraw", "merge"].includes(a.op))
    edit(db, c, a)
  if (a.op === "sort") sortCard(db, c, a, at)
  if (a.op === "answer") answerCard(c, a)
  const tier = c.priority
  transition(db, c, a)
  // A drop into another tier says so: "Moved B-12 to High", not a plain reorder.
  const text =
    a.op === "reorder" && c.priority !== tier
      ? `Moved ${c.id} to ${TIER_NAMES[c.priority]} · ${c.title}`
      : `${VERBS[a.op]} ${c.id} · ${c.title}`
  dropRepeatedRank(db, c, a, actor, text)
  record(db, actor, text, at, c)
}
