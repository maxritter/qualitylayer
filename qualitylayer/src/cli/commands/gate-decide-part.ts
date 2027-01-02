// `gate decide approve --task <part>` from the session that looks after the large change: the person said it in
// that chat, since the part's review opened. The part's page shows it, and the part's own agent goes on.

import { readConfig } from "../../core/config.ts"
import * as gate from "../../core/gate/gate.ts"
import type { LedPart } from "../../core/handoff/part-lead.ts"
import { afterApproval } from "../../core/next/after-approval.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { finalizeGateRecord } from "../../server/api-gates.ts"
import { taken } from "./gate-decide.ts"
import { approveLater } from "./gate-decide-later.ts"
import { personDecides } from "./person-words.ts"
import { approvesAnother, decideOwnStage } from "./stage-decide.ts"

export async function approvePart(
  ctx: Ctx,
  part: LedPart,
  rest: string[],
): Promise<Result<unknown>> {
  const { task } = part
  const [asked, args] = taken(rest, "--asked")
  const later = task.stage === "shipped" ? await approveLater(ctx, task, asked, part) : null
  if (later !== null) return later
  const another = asked ? await approvesAnother(ctx, task, asked) : null
  if (another !== null) return err({ code: "bad_args", message: another })
  return (await decideOwnStage(ctx, task, args, asked, part)) ?? approveReview(ctx, part, asked)
}

/** Its Plan or its finished change, which waits for them. */
async function approveReview(
  ctx: Ctx,
  part: LedPart,
  asked: string | undefined,
): Promise<Result<unknown>> {
  const { task } = part
  const current = await gate.readGate(ctx, task)
  if (current?.decision !== "pending")
    return current?.decision === "approved"
      ? ok({ task: task.slug, decided: "approved", already: true })
      : err({ code: "no_gate", message: `${task.slug} waits for no approval now.` })
  const said = await personDecides(ctx, task, {
    quote: asked,
    since: current.opened,
    what: "approves this part",
    command: typedAs(["gate", "decide", "approve", "--task", task.slug]),
    part,
  })
  if (!said.ok) return said
  // A session of its own for the build is the App's to open: here the part's agent goes on itself.
  const fresh = (await readConfig(ctx)).planHandover === "fresh"
  const handover = fresh && current.target !== gate.FINAL ? ("continue" as const) : undefined
  const done = await gate.record(ctx, task, "approved", {
    ...(said.data === null ? {} : { asked: said.data.message }),
    ...(handover === undefined ? {} : { handover }),
    outsider: true,
    saidOn: current,
  })
  const followed = await finalizeGateRecord({ ctx, task, done, shipping: false, handover })
  if (!followed.ok) return followed
  const message =
    current.target === gate.FINAL
      ? (await afterApproval(ctx, task)).message
      : "The Plan of this part is approved. Its own agent builds it."
  return ok({ task: task.slug, decided: "approved", message })
}
