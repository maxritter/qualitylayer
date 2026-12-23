// The `brief [plan|implement|verify]` verb and staged-baseline attachment.

import { join } from "node:path"
import { implementPayload } from "#engine"
import { phaseText } from "#workflow"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { readBuildRecord } from "./docs/build-log.ts"
import { allTasks } from "./docs/outline.ts"
import { ownStagePayload } from "./factory-runtime/stage-compass.ts"
import { withRoundBrief } from "./gate/comment-listing.ts"
import { readBuildStart, stagedBaseline, withStagedBaseline } from "./git/build-start.ts"
import { readBuildLead } from "./next/build-lead.ts"
import { planPayload } from "./next/plan.ts"
import { refused } from "./next/refusal.ts"
import { base, type NextPayload } from "./next/shared.ts"
import { finalPayload, verifyBrief } from "./next/verify.ts"
import { onTask, START_MOVE } from "./next.ts"
import { commitBriefMarker, onceText, stepPhaseText } from "./next-once.ts"
import { resolveRepo } from "./paths.ts"
import { withTaskComments } from "./planning-comments.ts"
import { reconcile } from "./task/reconcile.ts"
import { resolveTask, type Task } from "./task/store.ts"
import { type TaskFlow, taskFlow } from "./task-flow.ts"

export { commitBriefMarker, onceText }

export type BriefStep = "plan" | "implement" | "verify"
type Reply = Promise<Result<NextPayload>>

/**
 * The staged files from before the build that the cards, once written, name: said once, with the
 * first brief that has the cards. `build start` comes before the cards and can name none of them.
 */
async function withCardsStaged(
  ctx: Ctx,
  task: Task,
  flow: TaskFlow,
  payload: NextPayload,
): Promise<NextPayload> {
  if (flow.plan === null || allTasks(flow.plan).length === 0) return payload
  const noted = join(task.runtimeDir, "staged-baseline-noted.json")
  if (await ctx.fs.exists(noted)) return payload
  const start = await readBuildStart(ctx, task)
  if (start === null) return payload
  const found = stagedBaseline(start, flow.plan)
  await ctx.fs.atomicWrite(noted, `${JSON.stringify({ at: ctx.clock.now() })}\n`)
  return found !== null && found.named_by_cards.length > 0
    ? withStagedBaseline(payload, found)
    : payload
}

async function implementBriefReply(ctx: Ctx, task: Task): Reply {
  if ((await readBuildLead(ctx, task)) === null) {
    return ok(
      base(task, {
        phase: "implement",
        instructions: phaseText(task.type === "bugfix" ? "implement-bugfix" : "implement") ?? "",
        message: "No session builds this task yet: qualitylayer build start takes it here.",
      }),
    )
  }
  const checked = await reconcile(ctx, task)
  if (!checked.ok) return checked
  const flow = await taskFlow(ctx, task)
  const payload = await implementPayload(ctx, task, flow, await readBuildRecord(ctx, task))
  return ok(
    await onceText(ctx, task, "implement", await withCardsStaged(ctx, task, flow, payload), {
      baseText: stepPhaseText(task, "implement"),
    }),
  )
}

async function verifyBriefReply(ctx: Ctx, task: Task): Reply {
  if (task.stage === "shipped") return ok(await finalPayload(ctx, task))
  const checked = await reconcile(ctx, task)
  if (!checked.ok) return checked
  const verified = await verifyBrief(ctx, task)
  if (!verified.ok) return verified
  // The reply may be a move alone (run the checks, hand out the judge): the brief is still
  // Verify's text. An exit's reply keeps its own words: its question is all that is open.
  const said = typeof verified.data.instructions === "string" ? verified.data.instructions : ""
  const payload =
    verified.data.phase === "verify" && said === "" && verified.data.exit === undefined
      ? {
          ...verified.data,
          instructions: phaseText(task.type === "bugfix" ? "verify-bugfix" : "verify") ?? "",
        }
      : verified.data
  return ok(
    await onceText(ctx, task, "verify", payload, { baseText: stepPhaseText(task, "verify") }),
  )
}

function currentBriefStep(stage: Task["stage"]): BriefStep | null {
  if (stage === "plan" || stage === "implement" || stage === "verify") return stage
  return stage === "shipped" ? "verify" : null
}

async function briefReply(ctx: Ctx, asked?: BriefStep): Reply {
  return onTask(ctx, `brief ${asked ?? ""}`.trim(), async (task) => {
    const own = asked === undefined ? await ownStagePayload(ctx, task) : null
    if (own !== null) return ok(own)
    const current = currentBriefStep(task.stage)
    const step = asked ?? current
    if (step === null)
      return refused(`${task.slug} is ${task.stage}: no step's text applies.`, [START_MOVE])
    if (step !== current) {
      return ok(
        base(task, {
          phase: step,
          instructions:
            phaseText(task.type === "bugfix" ? `${step}-bugfix` : step) ?? phaseText(step) ?? "",
          message: `The ${step} text only: ${task.slug} is in ${task.stage}.`,
        }),
      )
    }
    if (step === "plan")
      return ok(
        await onceText(ctx, task, step, await planPayload(ctx, task), {
          baseText: stepPhaseText(task, "plan"),
        }),
      )
    return step === "implement" ? implementBriefReply(ctx, task) : verifyBriefReply(ctx, task)
  })
}

/**
 * `brief [plan|implement|verify]`: the step's text and payload. The current step's brief may start
 * its helpers (the research helpers, the security review); another step's is its text alone.
 */
export async function brief(ctx: Ctx, asked?: BriefStep): Reply {
  const reply = await briefReply(ctx, asked)
  // The person's comments on the planning documents come with the Plan's brief, once each, ahead
  // of the step's text.
  if (reply.ok && !reply.data.factory_stage) {
    const repo = await resolveRepo(ctx)
    const task = repo.ok ? await resolveTask(ctx, repo.data) : null
    if (task !== null && (!asked || asked === currentBriefStep(task.stage))) {
      const payload =
        reply.data.phase === "plan" ? await withTaskComments(ctx, task, reply.data) : reply.data
      return ok(await withRoundBrief(ctx, task, payload))
    }
  }
  return reply
}
