// `qualitylayer verify` (deterministic 0-token verification over git diff <base>...HEAD + working
// tree + untracked files: checks, diff-scoped security, Qlty, optional tla-ts/Sonar) and workflow
// verbs `verify judge | recheck | fix | keep-red`.

import type { VerifyVerb } from "../../core/next/verify.ts"
import { type NextPayload, verifyVerbCmd } from "../../core/next.ts"
import { resolveRepo } from "../../core/paths.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { verifyModeOf } from "../../core/task/stages.ts"
import { appendEvent, readEvents, resolveTask } from "../../core/task/store.ts"
import { independentReviewActive } from "../../core/task-flow.ts"
import {
  type DeterministicVerifyReport,
  runDeterministicVerify,
} from "../../core/verify-deterministic.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { withTaskExtras } from "./next.ts"
import { parseArgs } from "./shared.ts"

const VERBS: readonly VerifyVerb[] = ["judge", "recheck", "fix", "keep-red"]

type VerifyCommandReply =
  | NextPayload
  | (DeterministicVerifyReport & {
      fast_path?: "small"
      fast_path_skipped?: string
      next?: string
      note?: string
    })

function smallFastPassSkipReason(fullPass: boolean, needsReview: number): string | null {
  if (!fullPass) {
    return "Run without --no-checks, --no-security, or --no-qlty before final review."
  }
  if (needsReview > 0) {
    return `${needsReview} unreviewed Qlty finding(s) remain. Fix or acknowledge them before final review.`
  }
  return null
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
    if (checksOk && formalOk && rawSecurityMatches > 0) {
      return {
        ...report,
        ...(task?.stage === "verify" ? { next: "qualitylayer verify judge --json" } : {}),
        note: "Project checks passed; raw scanner matches above are not automatically blockers. Inspect them, fix real issues, or proceed to independent security review to record dismissed false positives.",
      }
    }
    return report
  }
  if (task === null || task.stage !== "verify" || task.profile !== "small") return report
  const skipReason = smallFastPassSkipReason(fullPass, report.qlty.needsReview)
  if (skipReason !== null) return { ...report, fast_path_skipped: skipReason }
  if (await independentReviewActive(ctx, task))
    return {
      ...report,
      fast_path_skipped: "The deterministic checks passed. Independent review is required.",
      next: "qualitylayer verify judge --json",
    }
  const events = await readEvents(ctx, task)
  if (verifyModeOf(events, false) !== "yours") {
    await appendEvent(ctx, task, {
      event: "verify_result",
      passed: true,
      fast_path: "small_deterministic",
    })
  }
  return {
    ...report,
    fast_path: "small",
    next: "qualitylayer gate open final",
    note: "Before opening final review, write one sentence under Why in 03-verify.md explaining what the change solves (plus one line per user-visible change), then run qualitylayer gate open final.",
  }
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
      withTaskExtras(bound, await verifyVerbCmd(bound, first as VerifyVerb)),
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
  const report = await runDeterministicVerify(ctx, {
    base: typeof flags.base === "string" ? flags.base : undefined,
    includeSecurity,
    includeQlty,
    includeFormal: flags["no-formal"] !== true,
    includeChecks,
  })
  return ok(
    await maybeFastPassSmallTask(
      ctx,
      report,
      includeChecks && flags["no-security"] !== true && includeQlty,
    ),
  )
}
