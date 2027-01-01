import { isNativeAgent } from "../agents/ids.ts"
import {
  getCard,
  required,
  validateBranch,
  validateFactoryChoice,
  validateLabel,
  validateMachine,
  validatePriority,
  validateSource,
} from "./card-input.ts"
import type { Ledger } from "./store.ts"
import type { BoardAction, BoardCard } from "./types.ts"

/** The ids of `--depends-on`, an entry's `after` or the App's list; `null` and "none" clear. */
export function dependencyIds(value: BoardAction["dependsOn"]): string[] {
  const ids = typeof value === "string" ? value.split(",") : (value ?? [])
  return [...new Set(ids.map((id) => id.trim()).filter((id) => id && id !== "none"))]
}

/** Refuses a chain that leads back to the card, or through an archived one. */
export function assertReachable(db: Ledger, card: string, ids: string[]) {
  const seen = new Set<string>()
  const walk = (id: string) => {
    if (id === card) throw Error("That dependency creates a cycle.")
    if (seen.has(id)) return
    seen.add(id)
    const parent = getCard(db, id)
    if (parent.state === "archived") throw Error("Restore the prerequisite first.")
    for (const next of parent.dependsOn ?? []) walk(next)
  }
  for (const id of ids) walk(id)
}

function dependencies(db: Ledger, c: BoardCard, value: BoardAction["dependsOn"]) {
  const ids = dependencyIds(value)
  assertReachable(db, c.id, ids)
  if (ids.length) c.dependsOn = ids
  else delete c.dependsOn
}
function addEvidence(c: BoardCard, a: BoardAction) {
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
  if (c.context.length > 100) throw Error("Keep at most 100 sources on one idea.")
}

function setOrClear<
  K extends "label" | "machine" | "branch" | "allowOriginBehind" | "factory" | "factoryWhy",
>(c: BoardCard, key: K, value: BoardCard[K] | undefined) {
  if (value === undefined) delete c[key]
  else c[key] = value
}

/** Where and how the card starts: its machine, branch and factory. */
function editTarget(c: BoardCard, a: BoardAction) {
  if (a.machine !== undefined) setOrClear(c, "machine", validateMachine(a.machine))
  if (a.branch !== undefined) setOrClear(c, "branch", validateBranch(a.branch))
  if (a.allowOriginBehind !== undefined)
    setOrClear(c, "allowOriginBehind", a.allowOriginBehind ? true : undefined)
  if (a.factory !== undefined) {
    setOrClear(c, "factory", validateFactoryChoice(a.factory))
    // The sentence belongs to the choice it was given for.
    setOrClear(c, "factoryWhy", a.factoryWhy?.trim().slice(0, 300) || undefined)
  }
}

export function edit(db: Ledger, c: BoardCard, a: BoardAction) {
  if (a.title !== undefined && a.op !== "link") {
    c.title = required(a.title, "an outcome", 200)
    if (/[\r\n]/.test(c.title)) throw Error("Use one line for the outcome.")
  }
  if (a.priority !== undefined) c.priority = validatePriority(a.priority)
  if (a.label !== undefined) setOrClear(c, "label", validateLabel(a.label))
  if (a.agent !== undefined) {
    if (!isNativeAgent(a.agent)) throw Error("Choose a native planning agent.")
    c.agent = a.agent
  }
  editTarget(c, a)
  if (a.dependsOn !== undefined) dependencies(db, c, a.dependsOn)
  addEvidence(c, a)
}
