// The drawn page a Plan or final decision covers, saved with the decision. At the Plan the page is
// part of what is agreed, so another one than the person saw is refused. The final approval is of the
// change: a page redrawn meanwhile asks nothing again, and the version they read is the one on record.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { decidedVersion, keepDecidedPage } from "../stop/decision.ts"
import type { PageStamp } from "../stop/page-stamp.ts"
import { finalStop, planStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { type GateFile, PLAN_TARGET, type RecordOptions } from "./gate-types.ts"

/** Null: they decided without a page. Undefined: this factory has no such stop. */
export async function decidedPage(
  ctx: Ctx,
  task: Task,
  gate: Pick<GateFile, "target">,
  decision: "approved" | "changes",
  options: Pick<RecordOptions, "page">,
): Promise<Result<PageStamp | null | undefined>> {
  const stop = await (gate.target === PLAN_TARGET ? planStop : finalStop)(ctx, task)
  if (stop === null) return ok(undefined)
  const { version, moved } = await decidedVersion(ctx, task, stop, options.page)
  // The approved copy is kept when the approval is applied (baseline.ts).
  if (gate.target === PLAN_TARGET && decision === "approved")
    return moved === null ? ok(version) : err({ code: "review_pending", message: moved })
  await keepDecidedPage(ctx, task, stop, {
    copy: decision === "approved" ? "approved" : "seen",
    version,
  })
  return ok(version)
}
