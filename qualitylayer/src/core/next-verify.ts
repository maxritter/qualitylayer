// `build done` and `verify <verb>` verbs and Verify handoff deduplication.

import { phaseText } from "#workflow"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { ownStagePayload } from "./factory-runtime/stage-compass.ts"
import { FINAL, pendingDecision } from "./gate/gate.ts"
import { noteBuildLead, readBuildLead } from "./next/build-lead.ts"
import { buildDone } from "./next/implement.ts"
import type { LeftRed } from "./next/left-red.ts"
import { refused } from "./next/refusal.ts"
import { base, type NextPayload } from "./next/shared.ts"
import { shippedPayload } from "./next/ship.ts"
import { stageReviewsReply } from "./next/stage-reviews-reply.ts"
import { type VerifyVerb, verifyBrief, verifyVerb } from "./next/verify.ts"
import { onTask, START_MOVE } from "./next.ts"
import { approvalFirst, buildReady } from "./next-build.ts"
import { onceText, stepPhaseText } from "./next-once.ts"
import type { RepoRef } from "./paths.ts"
import { ensureBuildLog } from "./task/reconcile.ts"
import { loadTask, type Task } from "./task/store.ts"

type Reply = Promise<Result<NextPayload>>

/** Attach Verify's initial brief and step text right after `buildDone` moves Implement → Verify. */
async function verifyHandoff(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  done: Result<NextPayload>,
): Reply {
  if (!done.ok) return done
  const now = (await loadTask(ctx, repo, task.slug)) ?? task
  // A factory may put a stage of its own between the build and Verify: its text and moves come next.
  const own = await ownStagePayload(ctx, now, "The build is ready.")
  if (own !== null) return ok(own)
  const verified = await verifyBrief(ctx, now)
  if (!verified.ok) return done
  const said = typeof verified.data.instructions === "string" ? verified.data.instructions : ""
  const payload: NextPayload =
    verified.data.phase === "verify" && said === "" && verified.data.exit === undefined
      ? {
          ...done.data,
          ...verified.data,
          instructions: phaseText(now.type === "bugfix" ? "verify-bugfix" : "verify") ?? "",
        }
      : { ...done.data, ...verified.data }
  const step = String(payload.phase ?? "verify")
  return ok(
    await onceText(ctx, now, step, payload, {
      setAlready: false,
      ...(step === "verify" ? { baseText: stepPhaseText(now, "verify") } : {}),
    }),
  )
}

/** Deduplicate Verify/Final step text when a verify verb returns a full step brief. */
async function dedupeVerifyReply(ctx: Ctx, task: Task, out: Result<NextPayload>): Reply {
  if (!out.ok) return out
  const phase = typeof out.data.phase === "string" ? out.data.phase : null
  if (phase === "verify" || phase === "final")
    return ok(
      await onceText(ctx, task, phase, out.data, {
        setAlready: false,
        ...(phase === "verify" ? { baseText: stepPhaseText(task, "verify") } : {}),
      }),
    )
  return out
}

/** `build done [--defer "<why>"]`: the build is ready, Implement → Verify, returning Verify's first move directly. */
export async function buildDoneVerb(ctx: Ctx, defer: string | null): Reply {
  return onTask(ctx, "build done", async (task, repo) => {
    if (task.stage === "plan") return approvalFirst(ctx, task)
    if (task.stage === "verify" || task.stage === "shipped")
      return ok(base(task, { already: true, message: `${task.slug} is in ${task.stage}.` }))
    if (task.stage !== "implement") return refused(`${task.slug} is ${task.stage}.`, [START_MOVE])
    if ((await readBuildLead(ctx, task)) === null) {
      await noteBuildLead(ctx, task)
      await ensureBuildLog(ctx, task)
    }
    const ready = await buildReady(ctx, task)
    if (!ready.ok) return ready
    return verifyHandoff(ctx, repo, task, await buildDone(ctx, task, defer))
  })
}

async function verifyStageGuard(
  ctx: Ctx,
  task: Task,
  verb: VerifyVerb,
): Promise<Result<NextPayload> | null> {
  if (task.stage === "plan") return approvalFirst(ctx, task)
  if (task.stage === "implement") {
    return refused(`${task.slug} is still in Implement.`, [
      { what: "the build declared ready", move: "qualitylayer build done" },
    ])
  }
  // After the approval, a fix for what the pull request says is rechecked before it is pushed.
  if (task.stage === "shipped") {
    return verb === "recheck"
      ? ok(await shippedPayload(ctx, task))
      : ok(base(task, { already: true, message: `${task.slug} is approved; ship lands it.` }))
  }
  return task.stage !== "verify" ? refused(`${task.slug} is ${task.stage}.`, [START_MOVE]) : null
}

/** `verify judge | recheck | fix | keep-red`. */
export async function verifyVerbCmd(ctx: Ctx, verb: VerifyVerb, left?: LeftRed): Reply {
  return onTask(ctx, `verify ${verb}`, async (task) => {
    const stage = await stageReviewsReply(ctx, task)
    if (stage !== null) return stage
    const blocked = await verifyStageGuard(ctx, task, verb)
    if (blocked !== null) return blocked
    // The person's approval always saves; once it is recorded the agents' verbs give way to it.
    const decided = await pendingDecision(ctx, task)
    if (decided !== null && decided.target === FINAL && decided.decision === "approved") {
      return refused("The person approved the change.", [
        { what: "their approval, applied", move: "qualitylayer next" },
      ])
    }
    const ready = await buildReady(ctx, task)
    if (!ready.ok) return ready
    return dedupeVerifyReply(ctx, task, await verifyVerb(ctx, task, verb, left))
  })
}
