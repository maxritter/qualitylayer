// `qualitylayer verify` (deterministic 0-token verification over git diff <base>...HEAD + working
// tree + untracked files: checks, diff-scoped security, Qlty, optional tla-ts/Sonar) and workflow
// verbs `verify judge | recheck | fix | keep-red`.

import { scansNotRun } from "../../core/code-quality/scanners/not-run.ts"
import { runVerifySuite, type VerifySuite } from "../../core/factory-runtime/verify-stage.ts"
import { requestMoves, untakenRequest } from "../../core/gate/untaken-request.ts"
import type { VerifyVerb } from "../../core/next/verify.ts"
import { factoryOpen } from "../../core/next/verify-factory.ts"
import { type NextPayload, verifyVerbCmd } from "../../core/next.ts"
import { resolveRepo } from "../../core/paths.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { openStepsMove, proofByChecks, stepCommand } from "../../core/step-proof.ts"
import { verifyModeOf } from "../../core/task/stages.ts"
import { appendEvent, readEvents, resolveTask } from "../../core/task/store.ts"
import { independentReviewActive } from "../../core/task-flow.ts"
import { recordWithoutIndependentJudge } from "../../core/verification.ts"
import { codeHealthNotChecked } from "../../core/verify-code-health.ts"
import {
  type DeterministicVerifyReport,
  runDeterministicVerify,
  verifySummary,
} from "../../core/verify-deterministic.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { documentExportCmd, documentExportUsage } from "./document-export.ts"
import { withTaskExtras } from "./next.ts"
import { documentShareCmd, documentShareUsage } from "./share.ts"
import { parseArgs } from "./shared.ts"
import { withPageToDraw, withReviewShown } from "./verify-page.ts"

const VERBS: readonly VerifyVerb[] = ["judge", "recheck", "fix", "keep-red"]

type VerifyCommandReply =
  | NextPayload
  | (DeterministicVerifyReport & {
      fast_path?: "small"
      fast_path_skipped?: string
      next?: string
      note?: string
    })

/** The reply's note with code-health findings to fix, and what did not run and why. */
function withLaneNotes<T extends DeterministicVerifyReport & { note?: string }>(reply: T): T {
  const gap = codeHealthNotChecked(reply.qlty)
  const scans = scansNotRun(reply.security)
  const missing = [gap, scans].some((words) => words?.includes("not installed"))
  const words = [
    reply.qlty.introduced.length > 0 &&
      "This change added or worsened the Qlty findings in `qlty.introduced`. Fix them and run verify again; acknowledge one only when Qlty misreads the code (`qualitylayer quality acknowledge <id> --false-positive`).",
    reply.note,
    gap,
    scans && `${scans}.`,
    (gap || scans) &&
      "The result does not depend on what did not run: go on, and say so in the record.",
    missing && "`qualitylayer quality setup` may install what is missing; try it once.",
  ].filter(Boolean)
  return words.length > 0 ? { ...reply, note: words.join(" ") } : reply
}

/** What the commands printed, as quoted data; which one failed and how stays in its own fields. */
function withQuotedOutput<T extends DeterministicVerifyReport>(reply: T): T {
  const quoted = <R extends { output: string }>(row: R): R => ({
    ...row,
    output: quotedBlock(row.output),
  })
  return {
    ...reply,
    checks: reply.checks.map(quoted),
    formal: { ...reply.formal, models: reply.formal.models.map(quoted) },
  }
}

/**
 * Only a small task with no independent review due may use the deterministic result
 * as its standing pass. The profile alone does not determine the review policy.
 */
async function maybeFastPassSmallTask(
  ctx: Ctx,
  report: DeterministicVerifyReport,
  fullPass: boolean,
): Promise<
  DeterministicVerifyReport & {
    fast_path?: "small"
    fast_path_skipped?: string
    /** Done means steps no green check proves on this code. */
    unproven?: string[]
    next?: string
    note?: string
  }
> {
  const repo = await resolveRepo(ctx)
  const task = repo.ok ? await resolveTask(ctx, repo.data).catch(() => null) : null
  if (!report.ok) {
    const checksOk = report.checks.every((item) => item.passed)
    const formalOk = report.formal.status !== "failed"
    const rawSecurityMatches = report.security.reduce((sum, scan) => sum + scan.findings.length, 0)
    const healthOk = report.qlty.introduced.length === 0
    if (checksOk && formalOk && healthOk && rawSecurityMatches > 0) {
      return {
        ...report,
        ...(task?.stage === "verify" ? { next: "qualitylayer verify judge --json" } : {}),
        note: "Project checks passed; raw scanner matches above are not automatically blockers. Inspect them, fix real issues, or proceed to independent security review to record dismissed false positives.",
      }
    }
    return report
  }
  if (task === null || task.stage !== "verify" || task.profile !== "small") return report
  if (!fullPass)
    return {
      ...report,
      fast_path_skipped:
        "Run without --no-checks, --no-security, or --no-qlty before final review.",
    }
  if (await independentReviewActive(ctx, task))
    return {
      ...report,
      fast_path_skipped: "The deterministic checks passed. Independent review is required.",
      next: "qualitylayer verify judge --json",
    }
  if ((await factoryOpen(ctx, task)).length > 0)
    return {
      ...report,
      fast_path_skipped:
        "The deterministic checks passed. The factory's own reviews are still open.",
      next: "qualitylayer verify judge --json",
    }
  const asked = await untakenRequest(ctx, task)
  if (asked.length > 0) return { ...report, fast_path_skipped: requestMoves(asked) }
  const events = await readEvents(ctx, task)
  const notChecked = codeHealthNotChecked(report.qlty)
  const scans = scansNotRun(report.security)
  // The checks stand for the change as it is now, also when the code moved after an earlier run. They
  // are its pass once every step is proven on this code: until then the review stays the agent's.
  await recordWithoutIndependentJudge(ctx, task)
  const open = (await proofByChecks(ctx, task))?.open ?? []
  const [first] = open
  if (first !== undefined)
    return {
      ...report,
      fast_path: "small",
      next: stepCommand(first),
      unproven: open,
      note: `No fresh reviewer is due, so the recorded checks are the proof. ${openStepsMove(open)} Draw the result page while \`page\` asks for it, then run \`qualitylayer verify judge\`: it turns the review to the person.`,
    }
  if (verifyModeOf(events, false) !== "yours") {
    await appendEvent(ctx, task, {
      event: "verify_result",
      passed: true,
      fast_path: "small_deterministic",
      ...(notChecked ? { code_health: notChecked } : {}),
      ...(scans ? { scans } : {}),
    })
  }
  return {
    ...report,
    fast_path: "small",
    next: "qualitylayer gate open final",
    note: "Draw the result page while `page` asks for it; a small change gets a small page. Then run qualitylayer gate open final.",
  }
}

/** A full run in a factory's Verify also runs the suite that stage names, on the same report. */
async function withFactorySuite(
  ctx: Ctx,
  report: DeterministicVerifyReport,
  fullPass: boolean,
): Promise<DeterministicVerifyReport & { suite?: VerifySuite }> {
  const repo = fullPass ? await resolveRepo(ctx) : null
  const task = repo?.ok ? await resolveTask(ctx, repo.data).catch(() => null) : null
  const ran = task === null ? null : await runVerifySuite(ctx, task, report)
  if (!ran?.ok || ran.data === null) return report
  const suite = ran.data
  const whole = { ...report, ok: report.ok && suite.fact !== "suite.failed" }
  return { ...whole, summary: verifySummary(whole, [suiteWords(suite)]), suite }
}

/** The factory's checks in the summary: how they went, and which ones failed. */
function suiteWords({ label, fact, checks }: VerifySuite): string {
  const failed = checks.filter(({ outcome }) => outcome === "failed").map(({ check }) => check)
  if (failed.length > 0) return `${label}: ${failed.join(", ")} failed`
  return `${label}: ${fact === "suite.passed" ? "passed" : "not complete"}`
}

/** `verify export` writes the Review to a file and `verify share` to a link; everything else verifies. */
export async function verifyOrExportCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "share") return documentShareCmd(ctx, "verify", args.slice(1))
  return args[0] === "export"
    ? documentExportCmd(ctx, "verify", args.slice(1))
    : verifyCmd(ctx, args)
}

export async function verifyCmd(ctx: Ctx, args: string[]): Promise<Result<VerifyCommandReply>> {
  const [first, ...rest] = args
  if (first !== undefined && VERBS.includes(first as VerifyVerb)) {
    if (rest.length > 0)
      return err({
        code: "bad_args",
        message:
          "usage: qualitylayer verify [run] [--base <rev>] [--security] [--no-security] [--no-qlty] [--no-formal] [--no-checks] · verify judge | recheck | fix | keep-red",
      })
    return withManagedRunNext(ctx, [], async (bound) =>
      withTaskExtras(
        bound,
        await withReviewShown(bound, await verifyVerbCmd(bound, first as VerifyVerb)),
      ),
    )
  }
  const flagArgs = first === "run" ? rest : args
  const { positional, flags } = parseArgs(flagArgs, ["base"])
  if (positional.length > 0) {
    return err({
      code: "bad_args",
      message:
        "usage: qualitylayer verify [--base <rev>] [--security] [--no-security] [--no-qlty] [--no-formal] [--no-checks] · verify judge | recheck | fix | keep-red",
    })
  }
  const includeSecurity =
    flags["no-security"] === true ? false : flags.security === true ? true : undefined
  const includeQlty = flags["no-qlty"] !== true
  const includeChecks = flags["no-checks"] !== true
  const fullPass = includeChecks && flags["no-security"] !== true && includeQlty
  const report = await withFactorySuite(
    ctx,
    await runDeterministicVerify(ctx, {
      base: typeof flags.base === "string" ? flags.base : undefined,
      includeSecurity,
      includeQlty,
      includeFormal: flags["no-formal"] !== true,
      includeChecks,
    }),
    fullPass,
  )
  const passed = await maybeFastPassSmallTask(ctx, report, fullPass)
  const reply = fullPass ? await withPageToDraw(ctx, passed) : passed
  return ok(withQuotedOutput(withLaneNotes(reply)))
}

const VERB_USAGE: Record<VerifyVerb, string> = {
  judge:
    "qualitylayer verify judge [--task <task>] [--json]   (hand out the fresh reviewer with its brief and where it records, or read its verdicts once it has finished)",
  recheck:
    "qualitylayer verify recheck [--task <task>] [--json]   (after a fix: a fresh reviewer rechecks what failed and the lines the fix changed)",
  fix: "qualitylayer verify fix [--task <task>] [--json]   (one more fix round within the approved scope: after a failed judgement, or on the person's answer at the exit)",
  "keep-red":
    "qualitylayer verify keep-red [--task <task>] [--json]   (on the person's answer: keep the red project checks red and open their review)",
}

/** `verify <verb> --help`: that verb's own usage; null for plain `verify --help`. */
export function verifySubUsage(sub: string | undefined): string | null {
  if (sub === "export") return documentExportUsage("verify")
  if (sub === "share") return documentShareUsage("verify")
  return VERBS.includes(sub as VerifyVerb) ? VERB_USAGE[sub as VerifyVerb] : null
}
