import { createHash } from "node:crypto"
import type { Ctx, Result } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { BOARD_RECEIPTS_MAX } from "../home-caps.ts"
import type { RepoRef } from "../paths.ts"
import { loadTask, registerProject } from "../task/store.ts"
import { getCard } from "./card-input.ts"
import { type CardChange, manageCard, type TaskChange } from "./card-manage.ts"
import { refuseStarted } from "./card-session.ts"
import { atWorkOn } from "./drop-stop.ts"
import { apply, takesUp, undoDrop } from "./ledger-actions.ts"
import { type Actor, markOrigin } from "./origin.ts"
import { newCardAgent } from "./planners.ts"
import { cardSlug, taskAgent, workflowState } from "./progress.ts"
import { resolveSources } from "./sources.ts"
import { Conflict, type Ledger, snapshot, transact } from "./store.ts"
import type { BoardAction, BoardState } from "./types.ts"

export { getCard, required } from "./card-input.ts"
export { apply } from "./ledger-actions.ts"

const CARD_OPS = new Set([
  "archive-task",
  "restore-task",
  "delete-task",
  "recover",
  "archive-missing",
  "delete-idea",
])

/** A repeated request returns the board as it is; a reused ID for another change is refused. */
function replayed(db: Ledger, key: unknown, hash: string) {
  if (key === undefined) return false
  if (typeof key !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(key))
    throw Error("Invalid board request ID.")
  if (!Object.hasOwn(db.receipts, key)) return false
  if (db.receipts[key] !== hash) throw new Conflict("Use a new request ID for a different change.")
  return true
}

/** Returns true when the task already has a card and the board is left unchanged. */
async function linkTask(input: CardChange, ref: string) {
  const { ctx, repo, db, actor } = input
  const task = await loadTask(ctx, repo, cardSlug(repo, ref))
  if (!task || task.type === "chat" || task.earlier)
    throw Error("Choose a workflow task in this project.")
  if (db.cards.some((c) => c.task === ref)) return true
  const own = await taskAgent(ctx, task)
  const agent = isNativeAgent(own) ? own : await newCardAgent(ctx)
  apply(db, { op: "create", title: task.title, agent }, actor, ctx.clock.now())
  const linked = db.cards.at(-1)
  if (linked) Object.assign(linked, { task: ref }, await workflowState(ctx, task))
  return false
}

async function applyWithDefaultAgent({ ctx, db, action, actor }: CardChange) {
  refuseStarted(ctx, db, action)
  const chosen = !action.id && !action.agent ? await newCardAgent(ctx) : undefined
  apply(db, isNativeAgent(chosen) ? { ...action, agent: chosen } : action, actor, ctx.clock.now())
}

/** A dropped part somebody still works on has its agent: the person wants it again, and it goes on there. */
async function goesOn({ ctx, repo, db, action }: CardChange): Promise<boolean> {
  const card = db.cards.find(({ id }) => id === action.id)
  if (!card || !takesUp(card, action) || (await atWorkOn(ctx, repo, card)).length === 0)
    return false
  undoDrop(db, card, ctx.clock.now(), "Taken up again")
  return true
}

async function claimStart({ ctx, repo, db }: CardChange, changed: string) {
  const startedCard = getCard(db, changed)
  db.claims[changed] = {
    root: repo.root,
    key: "",
    agent: startedCard.agent,
    ...(startedCard.machine ? { machine: startedCard.machine } : {}),
    ...(startedCard.branch ? { branch: startedCard.branch } : {}),
  }
  await registerProject(ctx, repo)
}

async function settleChangedCard(input: CardChange, by: Actor) {
  const { db, action } = input
  const changed = db.activity[0]?.card
  if (!changed) return
  if (!action.id && action.op !== "link-task") markOrigin(db, getCard(db, changed), by)
  if (action.op === "start") await claimStart(input, changed)
  if (["withdraw", "archive", "merge"].includes(action.op)) delete db.claims[changed]
  if (action.context || action.op === "start" || action.op === "retry")
    await resolveSources(input.ctx, input.repo, getCard(db, changed).context)
}

function keepReceipt(db: Ledger, key: string | undefined, hash: string) {
  if (!key) return
  db.receipts[key] = hash
  db.receipts = Object.fromEntries(Object.entries(db.receipts).slice(-BOARD_RECEIPTS_MAX))
}

export async function changeBoard(
  ctx: Ctx,
  repo: RepoRef,
  action: BoardAction,
  by: Actor,
  change?: TaskChange,
): Promise<Result<BoardState>> {
  return transact(ctx, repo, async (db) => {
    const input: CardChange = { ctx, repo, db, action, actor: by.name, change }
    const key = action.requestId
    const hash = createHash("sha256").update(JSON.stringify(action)).digest("hex")
    if (replayed(db, key, hash)) return snapshot(db)
    if (action.revision !== undefined && action.revision !== db.revision)
      throw new Conflict("The board changed. Refresh and retry your edit.")
    if (CARD_OPS.has(action.op)) await manageCard(input)
    else if (action.op === "link-task" && action.ref) {
      if (await linkTask(input, action.ref)) return snapshot(db)
    } else if (await goesOn(input)) {
      keepReceipt(db, key, hash)
      return snapshot(db)
    } else await applyWithDefaultAgent(input)
    await settleChangedCard(input, by)
    keepReceipt(db, key, hash)
    if (db.revision === 1) await registerProject(ctx, repo)
    return snapshot(db)
  })
}
