import { isNativeAgent } from "../agents/ids.ts"
import {
  getCard,
  required,
  validateBranch,
  validateFactoryChoice,
  validateMachine,
  validatePriority,
  validateSource,
} from "./card-input.ts"
import { Conflict, type Ledger } from "./store.ts"
import type { BoardAction, BoardCard } from "./types.ts"

function dependency(db: Ledger, c: BoardCard, id: string | null) {
  if (!id) {
    delete c.dependsOn
    return
  }
  const seen = new Set([c.id])
  let next: string | undefined = id
  while (next) {
    if (seen.has(next)) throw Error("That dependency creates a cycle.")
    seen.add(next)
    const parent = getCard(db, next)
    if (parent.state === "archived") throw Error("Restore the prerequisite first.")
    next = parent.dependsOn
  }
  c.dependsOn = id
}
function addEvidence(db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.context !== undefined) {
    if (!Array.isArray(a.context)) throw Error("Context must be a list.")
    const list = a.context.map(validateSource)
    c.context = a.op === "link" ? [...c.context, ...list] : list
  }
  if (a.op === "unlink") {
    if (!Number.isInteger(a.index) || a.index === undefined || !c.context[a.index])
      throw Error("Choose a context index on this card.")
    c.context.splice(a.index, 1)
  }
  if (a.reports) {
    if (!Array.isArray(a.reports) || !a.reports.length) throw Error("Choose inbox reports.")
    const ids = new Set(a.reports)
    const reports = Array.from(ids, (id) => db.inbox.find((r) => r.id === id)).filter(
      (r) => r !== undefined,
    )
    if (reports.length !== ids.size)
      throw new Conflict("Some feedback has already moved. Refresh the inbox.")
    c.context.push(
      ...reports.map((r) => ({ kind: "feedback" as const, text: r.text, source: r.source })),
    )
    db.inbox = db.inbox.filter((r) => !ids.has(r.id))
  }
  if (c.context.length > 100) throw Error("Keep at most 100 sources on one idea.")
}

function setOrClear<K extends "machine" | "branch" | "allowOriginBehind" | "factory">(
  c: BoardCard,
  key: K,
  value: BoardCard[K] | undefined,
) {
  if (value === undefined) delete c[key]
  else c[key] = value
}

/** Where and how the card starts: its machine, branch and factory. */
function editTarget(c: BoardCard, a: BoardAction) {
  if (a.machine !== undefined) setOrClear(c, "machine", validateMachine(a.machine))
  if (a.branch !== undefined) setOrClear(c, "branch", validateBranch(a.branch))
  if (a.allowOriginBehind !== undefined)
    setOrClear(c, "allowOriginBehind", a.allowOriginBehind ? true : undefined)
  if (a.factory !== undefined) setOrClear(c, "factory", validateFactoryChoice(a.factory))
}

export function edit(db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.title !== undefined && a.op !== "link") {
    c.title = required(a.title, "an outcome", 200)
    if (/[\r\n]/.test(c.title)) throw Error("Use one line for the outcome.")
  }
  if (a.priority !== undefined) c.priority = validatePriority(a.priority)
  if (a.agent !== undefined) {
    if (!isNativeAgent(a.agent)) throw Error("Choose a native planning agent.")
    c.agent = a.agent
  }
  editTarget(c, a)
  if (a.dependsOn !== undefined) dependency(db, c, a.dependsOn)
  addEvidence(db, c, a)
}
