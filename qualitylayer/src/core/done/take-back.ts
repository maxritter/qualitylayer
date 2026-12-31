// `done --fixed "<id>"`: the agent fixed what it had left with a reason, so the reason is taken back.

import { type Ctx, err, type Result } from "../../ctx.ts"
import { leftRed } from "../red-checks.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { idsIn, unknownIds } from "./leave.ts"
import { leftNow } from "./left-open.ts"

/** Takes back the reasons these ids were left with; an approved change keeps what the person approved. */
export async function takeBack(
  ctx: Ctx,
  task: Task,
  what: string | undefined,
): Promise<Result<never> | null> {
  if (what === undefined || task.stage === "shipped") return null
  const left = await leftNow(ctx, task)
  const keys = new Map<string, unknown>([...left].map(([key, { id }]) => [id, key]))
  for (const command of (await leftRed(ctx, task)).keys())
    keys.set(`check:${command}`, `check:${command}`)
  const ids = idsIn(what)
  const unknown = ids.filter((id) => !keys.has(id))
  if (unknown.length > 0) {
    const known = keys.size === 0 ? "" : ` Left with a reason: ${[...keys.keys()].join(", ")}.`
    return err({ code: "bad_args", message: `${unknownIds(unknown)}${known}` })
  }
  for (const id of ids) {
    const key = keys.get(id)
    const { what: words, security, scanned } = left.get(key) ?? {}
    // A scan looks again by itself; until it finds nothing there, the reason stands.
    if (scanned) continue
    await appendEvent(ctx, task, {
      event: "left_over",
      by: "agent",
      id: key,
      fixed: true,
      ...(words === undefined ? {} : { what: words }),
      ...(security ? { security } : {}),
    })
  }
  return null
}
