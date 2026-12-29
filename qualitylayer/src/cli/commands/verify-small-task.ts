// A small task's `qualitylayer verify`: when its own checks are the pass, and what they still leave open.

import { requestMoves, untakenRequest } from "../../core/gate/untaken-request.ts"
import { factoryOpen } from "../../core/next/verify-factory.ts"
import { resolveRepo } from "../../core/paths.ts"
import { openStepsMove, proofByChecks, stepCommand } from "../../core/step-proof.ts"
import { resolveTask, type Task } from "../../core/task/store.ts"
import { independentReviewActive } from "../../core/task-flow.ts"
import { recordWithoutIndependentJudge } from "../../core/verification.ts"
import type { DeterministicVerifyReport } from "../../core/verify-deterministic.ts"
import type { Ctx } from "../../ctx.ts"

type SmallTaskReply = DeterministicVerifyReport & {
  fast_path?: "small"
  fast_path_skipped?: string
  /** Done means steps no green check proves on this code. */
  unproven?: string[]
  next?: string
  note?: string
}

/** A report that failed on raw scanner matches alone says so: the review judges those. */
function withScannerNote(report: DeterministicVerifyReport, task: Task | null): SmallTaskReply {
  const checksOk = report.checks.every((item) => item.passed)
  const formalOk = report.formal.status !== "failed"
  const rawSecurityMatches = report.security.reduce((sum, scan) => sum + scan.findings.length, 0)
  const healthOk = report.qlty.introduced.length === 0
  const onlyScannerMatches = checksOk && formalOk && healthOk && rawSecurityMatches > 0
  if (!onlyScannerMatches) return report
  return {
    ...report,
    ...(task?.stage === "verify" ? { next: "qualitylayer verify judge --json" } : {}),
    note: "Project checks passed; raw scanner matches above are not automatically blockers. Inspect them, fix real issues, or proceed to independent security review to record dismissed false positives.",
  }
}

/** Why a small task's green checks are not its pass yet; null when nothing else is due. */
async function whyNotFastPath(
  ctx: Ctx,
  task: Task,
  fullPass: boolean,
): Promise<Pick<SmallTaskReply, "fast_path_skipped" | "next"> | null> {
  if (!fullPass)
    return {
      fast_path_skipped:
        "Run without --no-checks, --no-security, or --no-qlty before final review.",
    }
  if (await independentReviewActive(ctx, task))
    return {
      fast_path_skipped: "The deterministic checks passed. Independent review is required.",
      next: "qualitylayer verify judge --json",
    }
  if ((await factoryOpen(ctx, task)).length > 0)
    return {
      fast_path_skipped:
        "The deterministic checks passed. The factory's own reviews are still open.",
      next: "qualitylayer verify judge --json",
    }
  const asked = await untakenRequest(ctx, task)
  return asked.length > 0 ? { fast_path_skipped: requestMoves(asked) } : null
}

/**
 * Only a small task with no independent review due may use the deterministic result
 * as its standing pass. The profile alone does not determine the review policy.
 */
export async function maybeFastPassSmallTask(
  ctx: Ctx,
  report: DeterministicVerifyReport,
  fullPass: boolean,
): Promise<SmallTaskReply> {
  const repo = await resolveRepo(ctx)
  const task = repo.ok ? await resolveTask(ctx, repo.data).catch(() => null) : null
  if (!report.ok) return withScannerNote(report, task)
  if (task === null || task.stage !== "verify" || task.profile !== "small") return report
  const skipped = await whyNotFastPath(ctx, task, fullPass)
  if (skipped !== null) return { ...report, ...skipped }
  // The checks stand for the change as it is now, also when the code moved after an earlier run. The
  // review stays the agent's until `verify judge`: the App opens it on the pass that command records,
  // and the result page is drawn before.
  await recordWithoutIndependentJudge(ctx, task)
  const open = (await proofByChecks(ctx, task))?.open ?? []
  const [first] = open
  const steps = openStepsMove(open)
  return {
    ...report,
    fast_path: "small",
    next: first === undefined ? "qualitylayer verify judge" : stepCommand(first),
    ...(first === undefined ? {} : { unproven: open }),
    note: `No fresh reviewer is due, so the recorded checks are the proof.${steps === null ? "" : ` ${steps}`} Draw the result page while \`page\` asks for it; a small change gets a small page. Then run \`qualitylayer verify judge\`: it turns the review to the person.`,
  }
}
