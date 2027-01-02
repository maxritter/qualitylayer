// `done` on a large change: it is finished once every part has shipped, or the person dropped the rest.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { partName, partsOfTask } from "../board/task-parts.ts"
import type { BoardCard } from "../board/types.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { unknownIds } from "./leave.ts"
import { openComments, said } from "./missing.ts"
import { EACH_COMMENT } from "./replies.ts"
import type { Step } from "./review-steps.ts"
import type { DoneReply, MissingItem } from "./types.ts"

const STANDS: Partial<Record<BoardCard["state"], string>> = {
  idea: "it has not started",
  scheduled: "it waits for its turn",
  active: "it is being built",
  "needs-you": "it waits for the person",
  failed: "it could not start",
}

const openPart = ({ id, title, state }: BoardCard): MissingItem => ({
  id: partName(id),
  what: `${id} ${said(title)} has not shipped: ${STANDS[state] ?? state}`,
  leave: true,
})

/** What is left of the large change, and the command that waits for it: nothing here is built by this task. */
function partsReply(
  task: Task,
  whole: string,
  parts: MissingItem[],
  asked: MissingItem[],
): DoneReply {
  const wait = "qualitylayer tasks --wait"
  const one = parts.length === 1
  const words = [
    `${one ? "One part of this large change has" : `${parts.length} parts of this large change have`} not shipped, so it is not finished.`,
    ...(asked.length > 0 ? [EACH_COMMENT] : []),
    `Run \`${wait}\` in the background: it answers once a part needs somebody or ends. \`qualitylayer board show ${whole} --parts\` says where each stands and what comes next. Once all have shipped, run \`qualitylayer done\` again.`,
    'A part the person dropped: `qualitylayer done --leave "part:<id>" --why "<their reason>"`.',
  ]
  return {
    ...{ task: task.slug, kind: "missing", say: words.join(" ") },
    missing: [...asked, ...parts],
    then_do: wait,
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
  await appendEvent(ctx, task, { event: "point_left", by: "agent", id: name, what, why })
  return "dropped"
}

/** Before any check runs: while parts are built there is nothing of this task to check. */
export const partsShipped: Step = async (ctx, at) => {
  const { task } = at
  const openNow = async () => {
    const found = await partsOfTask(ctx, task)
    return found?.open.length ? { whole: found.whole.id, open: found.open } : null
  }
  let now = await openNow()
  const { leave, ...rest } = at.options
  const dropped = now && leave ? await dropPart(ctx, task, leave, now.open) : null
  if (dropped === "dropped") {
    at.options = rest
    now = await openNow()
  } else if (dropped !== null) return dropped
  if (now === null) return null
  const asked = await openComments(ctx, task)
  return ok(partsReply(task, now.whole, now.open.map(openPart), asked))
}
