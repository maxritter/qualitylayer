import { edit } from "./card-edit.ts"
import { getCard, required, validatePriority } from "./card-input.ts"
import { Conflict, type Ledger, record } from "./store.ts"
import type { BoardAction, BoardCard } from "./types.ts"

const TIER_NAMES = { high: "High", normal: "Normal", low: "Low" } as const
const VERBS: Record<string, string> = {
  create: "Created",
  edit: "Updated",
  group: "Grouped feedback on",
  start: "Scheduled",
  archive: "Archived",
  restore: "Restored",
  withdraw: "Returned to Ideas",
  retry: "Retried",
  link: "Linked context to",
  unlink: "Removed context from",
  reorder: "Reordered",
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
  if (db.cards.some((x) => x.dependsOn === c.id && x.state !== "archived"))
    throw Error("Remove dependent links first.")
  c.state = "archived"
}

function withdraw(_db: Ledger, c: BoardCard) {
  if (c.state !== "scheduled") throw Error("Only upcoming starts can return to Ideas.")
  // Product's legacy start may already have reserved a task. It stays
  // discoverable by its story on the next launch.
  delete c.task
  delete c.stage
  delete c.status
  delete c.remote
  c.state = "idea"
}

function schedule(db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.op === "retry" && c.state !== "failed") throw Error("Only failed starts can be retried.")
  if (db.claims[c.id]?.attempted)
    throw Error("Open the linked task to check its existing session before retrying.")
  c.state = "scheduled"
  delete c.error
}

function rank(_db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.priority !== undefined) c.priority = validatePriority(a.priority)
}

const IN_PLACE = new Set(["create", "group", "link", "unlink", "edit"])
const TRANSITIONS = new Map<string, (db: Ledger, c: BoardCard, a: BoardAction) => void>([
  ["restore", restore],
  ["archive", archive],
  ["withdraw", withdraw],
  ["retry", schedule],
  ["start", schedule],
  ["reorder", rank],
])

export function transition(db: Ledger, c: BoardCard, a: BoardAction) {
  if (IN_PLACE.has(a.op)) return
  const change = TRANSITIONS.get(a.op)
  if (!change) throw Error("Unknown board operation. Run qualitylayer board --help.")
  change(db, c, a)
  move(db, c, a.index)
}

/** Changes to the inbox or the whole board; false when the action is about one card. */
function applyToBoard(db: Ledger, a: BoardAction, actor: string, at: number) {
  if (a.op === "capture") {
    const text = required(a.text, "feedback")
    const source = required(a.source ?? "Note", "a source", 256)
    db.inbox.unshift({ id: `R-${db.nextReport++}`, text, source })
    record(db, actor, `Captured feedback from ${source}`, at)
    return true
  }
  if (a.op === "dismiss") {
    const report = db.inbox.find((r) => r.id === a.id)
    if (!report) throw new Conflict("That feedback has already moved. Refresh the inbox.")
    db.inbox = db.inbox.filter((r) => r.id !== report.id)
    record(db, actor, `Dismissed feedback ${report.id}`, at)
    return true
  }
  if (a.op !== "pause" && a.op !== "resume") return false
  db.paused = a.op === "pause"
  record(db, actor, db.paused ? "Paused new starts" : "Resumed planning", at)
  return true
}

function newCard(db: Ledger, a: BoardAction, at: number): BoardCard {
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
  if (applyToBoard(db, a, actor, at)) return
  const fresh = !a.id && ["create", "start", "group"].includes(a.op)
  const c = fresh ? newCard(db, a, at) : getCard(db, a.id)
  assertChangeable(db, c, a)
  if (fresh) db.cards.push(c)
  if (!["restore", "archive", "retry", "reorder", "withdraw"].includes(a.op)) edit(db, c, a)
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
