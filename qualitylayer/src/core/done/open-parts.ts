// `done` on a large change: it is finished once every part has shipped, or the person dropped the rest.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { dropPart as dropFromBoard, unconfirmedStart, undoDrop } from "../board/ledger-actions.ts"
import { transact } from "../board/store.ts"
import { partName, partsOfTask } from "../board/task-parts.ts"
import type { BoardCard } from "../board/types.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { stageWords } from "../integrations/ticket-file.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { unknownIds } from "./leave.ts"
import { leftNow } from "./left-open.ts"
import { openComments, said } from "./missing.ts"
import { EACH_COMMENT } from "./replies.ts"
import type { Step } from "./review-steps.ts"
import type { DoneReply } from "./types.ts"

const STANDS: Partial<Record<BoardCard["state"], string>> = {
  idea: "it has not started",
  scheduled: "it waits for its turn",
  active: "it is being built",
  "needs-you": "it waits for the person",
}

type Found = NonNullable<Awaited<ReturnType<typeof partsOfTask>>>

/** Why a part stays where it is until somebody moves it, and the command that does; null where it goes on. */
function stuck({ id, state, error, dependsOn = [] }: BoardCard, { gone, claims }: Found) {
  if (state === "failed") {
    const { attempted, machine } = claims[id] ?? {}
    if (attempted && machine) {
      const move = `qualitylayer board show ${id}`
      return { move, words: `${unconfirmedStart(machine)}. \`${move}\` says where it stands` }
    }
    const move = `qualitylayer board retry ${id}`
    const why = error ? `: ${said(error)}` : ""
    return { move, words: `it could not start${why}. Put that right, then \`${move}\`` }
  }
  const dropped = dependsOn.filter((each) => gone.includes(each))
  if (dropped.length === 0 || (state !== "idea" && state !== "scheduled")) return null
  const rest = dependsOn.filter((each) => !gone.includes(each)).join(",") || "none"
  const move = `qualitylayer board depend ${id} --depends-on ${rest}`
  return { move, words: `it waits for ${dropped.join(" and ")}, which was dropped. \`${move}\`` }
}

/** What is left of the large change, and what moves it on: nothing here is built by this task. */
async function partsReply(ctx: Ctx, task: Task, found: Found): Promise<DoneReply> {
  const asked = await openComments(ctx, task)
  const instructions = await stageWords(ctx, task, await pinnedRunOf(ctx, task))
  const { whole, open } = found
  const wait = "qualitylayer tasks --wait"
  const held = open.map((part) => ({ part, stuck: stuck(part, found) }))
  const first = held.find((each) => each.stuck !== null)?.stuck
  const parts = held.map(({ part: { id, title, state }, stuck: why }) => ({
    id: partName(id),
    what: `${id} ${said(title)} has not shipped: ${why?.words ?? STANDS[state] ?? state}`,
    leave: true as const,
  }))
  const words = [
    `${parts.length === 1 ? "One part of this large change has" : `${parts.length} parts of this large change have`} not shipped, so it is not finished.`,
    ...(asked.length > 0 ? [EACH_COMMENT] : []),
    ...(first ? ["A part that cannot go on by itself names its command: run that first."] : []),
    `Each part asks the person itself. Unless a wait runs already, run \`${wait}\` in the background: it answers once a part needs somebody or ends. \`qualitylayer board show ${whole.id} --parts\` says where each stands and what comes next. Once all have shipped, run \`qualitylayer done\` again.`,
    'A part the person dropped: `qualitylayer done --leave "part:<id>" --why "<their reason>"`.',
  ]
  return {
    ...{ task: task.slug, kind: "missing", say: words.join(" ") },
    ...(instructions ? { instructions } : {}),
    missing: [...asked, ...parts],
    then_do: first?.move ?? wait,
  }
}

/** Records that the person dropped the part; null where `--leave` names none. */
async function dropPart(
  ctx: Ctx,
  task: Task,
  given: { what: string; why: string },
  open: readonly BoardCard[],
): Promise<Result<never> | "dropped" | null> {
  const name = given.what.trim()
  const why = given.why.replace(/\s+/g, " ").trim()
  if (!name.startsWith(partName("")) || why === "") return null
  const part = open.find(({ id }) => partName(id) === name)
  if (part === undefined) return err({ code: "bad_args", message: unknownIds([name]) })
  const what = `The part “${part.title}” has not shipped`
  const dropped = await transact(ctx, { id: task.repoId }, async (db) => {
    const card = db.cards.find(({ id }) => id === part.id)
    if (!card) throw Error(unknownIds([name]))
    await appendEvent(ctx, task, { event: "point_left", by: "agent", id: name, what, why })
    dropFromBoard(db, card, why, ctx.clock.now())
  })
  return dropped.ok ? "dropped" : dropped
}

/** A part started again on the Board, or shipped after all, is not among what stays open any more. */
async function takeBack(ctx: Ctx, task: Task, { parts }: Found): Promise<void> {
  const left = await leftNow(ctx, task)
  const back = parts.filter(({ id, dropped }) => dropped !== undefined || left.has(partName(id)))
  if (back.length === 0) return
  const ids = new Set(back.map(({ id }) => id))
  const taken = await transact(ctx, { id: task.repoId }, async (db) => {
    for (const card of db.cards) if (ids.has(card.id)) undoDrop(db, card, ctx.clock.now())
    for (const id of ids)
      if (left.has(partName(id)))
        await appendEvent(ctx, task, { event: "left_over", id: partName(id) })
  })
  if (!taken.ok) throw Error(taken.error.message)
}

/** Before any check runs: while parts are built there is nothing of this task to check. */
export const partsShipped: Step = async (ctx, at) => {
  const { task } = at
  const openNow = async () => {
    const found = await partsOfTask(ctx, task)
    if (found) await takeBack(ctx, task, found)
    return found?.open.length ? found : null
  }
  let now = await openNow()
  const { leave, ...rest } = at.options
  const dropped = now && leave ? await dropPart(ctx, task, leave, now.open) : null
  if (dropped === "dropped") {
    at.options = rest
    now = await openNow()
  } else if (dropped !== null) return dropped
  if (now === null) return null
  return ok(await partsReply(ctx, task, now))
}
