// `done --leave <id> --why "<why>"`: what truly cannot be fixed stays as it is, with the agent's reason.
// Nothing passes by it: the person's review shows it red or without proof, and why.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { runBaseCheck } from "../checks-base.ts"
import { FILE_LEFT } from "../git/left-out.ts"
import { taskFiles } from "../git/task-change.ts"
import { leaveRed } from "../next/left-red.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { pointNamed } from "./points.ts"

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

const holdsFile = async (ctx: Ctx, task: Task, path: string): Promise<boolean> =>
  (await taskFiles(ctx, task)).own.includes(path)

export async function leaveOpen(
  ctx: Ctx,
  task: Task,
  given: { what: string; why: string },
): Promise<Result<unknown>> {
  const why = oneLine(given.why)
  const id = given.what.trim()
  if (why === "" || id === "")
    return err({
      code: "bad_args",
      message:
        'Name what stays open and why, in one line the person reads: qualitylayer done --leave "<id>" --why "<why>"',
    })
  if (id.startsWith("check:")) {
    const check = id.slice("check:".length)
    // Whether it was red before this change stands beside the reason.
    await runBaseCheck(ctx, task, { only: [check] }).catch(() => null)
    return leaveRed(ctx, task, { why, check })
  }
  const n = /^(?:point:)?(\d+)$/.exec(id)?.[1]
  if (n !== undefined) {
    const point = await pointNamed(ctx, task, Number(n))
    if (!point.ok) return point
    const left = { id: `point:${n}`, asked: point.data.outcome, why }
    await appendEvent(ctx, task, { event: "point_left", by: "agent", ...left })
    return ok(left)
  }
  if (id.startsWith(FILE_LEFT) && !(await holdsFile(ctx, task, id.slice(FILE_LEFT.length))))
    return err({
      code: "bad_args",
      message: `${id.slice(FILE_LEFT.length)} is no uncommitted file of this change, so there is nothing to leave out.`,
    })
  if (id !== "page" && !/^(?:finding|review|file):/.test(id))
    return err({
      code: "bad_args",
      message: `Nothing here is called ${JSON.stringify(id)}. \`qualitylayer done\` names each open thing with its id.`,
    })
  await appendEvent(ctx, task, { event: "point_left", by: "agent", id, why })
  return ok({ id, why })
}
