import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { getCard } from "./card-input.ts"
import { transition } from "./ledger-actions.ts"
import { canRecover, linkedTask, updateProgress as refreshDisposition } from "./progress.ts"
import { Conflict, type Ledger, record } from "./store.ts"
import type { BoardAction, BoardCard, RemoteTaskBinding } from "./types.ts"

export type TaskChange = (op: string, ref: string, remote?: RemoteTaskBinding) => Promise<void>

function clearWorkflow(card: BoardCard) {
  delete card.task
  delete card.remote
  delete card.status
  delete card.stage
  delete card.error
  delete card.shipped
  delete card.shippedAt
}

export type CardChange = {
  ctx: Ctx
  repo: RepoRef
  db: Ledger
  action: BoardAction
  actor: string
  change?: TaskChange
}

function recoverCard({ ctx, db, action, actor }: CardChange, card: BoardCard) {
  const { op } = action
  clearWorkflow(card)
  delete db.claims[card.id]
  card.state = "idea"
  if (op === "archive-missing") transition(db, card, { op: "archive" })
  record(
    db,
    actor,
    `${card.state === "idea" && op === "recover" ? "Returned to Ideas" : "Archived idea"} · ${card.id}`,
    ctx.clock.now(),
    card,
  )
}

const recovers = (op: string) => op === "recover" || op === "archive-missing"

function recordTaskChange({ ctx, db, action, actor }: CardChange, card: BoardCard) {
  const { op } = action
  const verb = op === "archive-task" ? "Archived" : op === "restore-task" ? "Restored" : "Deleted"
  record(db, actor, `${verb} task · ${card.id}`, ctx.clock.now(), card)
}

function deleteTaskCard(db: Ledger, card: BoardCard) {
  clearWorkflow(card)
  card.state = "archived"
  delete db.claims[card.id]
}

function activeStatus(stage: string | undefined) {
  if (stage === "verify") return "Verifying"
  return stage === "implement" ? "Building" : "Planning"
}

function settleRemoteTask(op: string, db: Ledger, card: BoardCard) {
  if (op === "delete-task") deleteTaskCard(db, card)
  else if (op === "archive-task") {
    card.state = "archived"
    card.status = "Archived"
  } else if (op === "restore-task") {
    card.state = "active"
    card.status = activeStatus(card.stage)
  }
}

async function manageRemoteCard(input: CardChange, card: BoardCard, remote: RemoteTaskBinding) {
  const { db, action, change } = input
  const { op } = action
  const ref = remote.task
  if (recovers(op)) {
    if (card.status !== "Workflow unavailable")
      throw new Conflict("The remote workflow may still be available. Refresh the board.")
    recoverCard(input, card)
    return
  }
  if (!change) throw Error("The remote machine is unavailable. Refresh the board.")
  if (action.ref !== ref) throw new Conflict("The linked task changed. Refresh the board.")
  await change(op, ref, remote)
  settleRemoteTask(op, db, card)
  recordTaskChange(input, card)
}

/** Takes the links to a deleted card off another one. */
function forget(other: BoardCard, id: string) {
  for (const key of ["addedFrom", "overlaps", "partOf"] as const)
    if (other[key] === id) delete other[key]
}

function deleteIdea({ ctx, db, actor }: CardChange, card: BoardCard) {
  if (card.task || card.state !== "archived") throw Error("Archive the idea before deleting it.")
  if (db.cards.some((c) => c.dependsOn?.includes(card.id)))
    throw Error("Remove dependent links first.")
  db.cards = db.cards.filter((c) => c !== card)
  for (const event of db.activity) if (event.card === card.id) delete event.card
  for (const other of db.cards) forget(other, card.id)
  delete db.claims[card.id]
  record(db, actor, `Deleted idea ${card.id}`, ctx.clock.now())
}

async function manageLocalCard(input: CardChange, card: BoardCard, ref: string) {
  const { ctx, repo, db, action, change } = input
  const { op } = action
  const task = await linkedTask(ctx, repo, ref)
  if (recovers(op)) {
    if (task || !(await canRecover(ctx, repo, ref)))
      throw new Conflict("The workflow may still be available. Refresh the board.")
    recoverCard(input, card)
    return
  }
  if (!task || !change) throw Error("The workflow is unavailable. Refresh the board.")
  if (action.ref !== ref) throw new Conflict("The linked task changed. Refresh the board.")
  await change(op, ref)
  if (op === "delete-task") deleteTaskCard(db, card)
  else await refreshDisposition(ctx, repo, card)
  recordTaskChange(input, card)
}

export async function manageCard(input: CardChange) {
  const { db, action } = input
  const card = getCard(db, action.id)
  const { op } = action
  if (op.startsWith("delete-") && action.confirm !== card.id)
    throw Error(`Confirm deletion with --confirm ${card.id}.`)
  if (op === "delete-idea") return deleteIdea(input, card)
  const ref = card.task
  if (!ref || card.state === "scheduled") throw Error("Choose a card with a linked workflow.")
  if (card.remote) return manageRemoteCard(input, card, card.remote)
  return manageLocalCard(input, card, ref)
}
