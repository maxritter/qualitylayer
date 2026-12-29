// `qualitylayer verify` (deterministic 0-token verification over git diff <base>...HEAD + working
// tree + untracked files: checks, diff-scoped security, Qlty, optional tla-ts/Sonar) and workflow
// verbs `verify judge | recheck | fix | keep-red`.

import { scansNotRun } from "../../core/code-quality/scanners/not-run.ts"
import { runVerifySuite, type VerifySuite } from "../../core/factory-runtime/verify-stage.ts"
import { changeWords } from "../../core/git/task-change.ts"
import type { VerifyVerb } from "../../core/next/verify.ts"
import { type NextPayload, verifyVerbCmd } from "../../core/next.ts"
import { resolveRepo } from "../../core/paths.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { resolveTask } from "../../core/task/store.ts"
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
import { maybeFastPassSmallTask } from "./verify-small-task.ts"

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
    changeWords(reply.diff),
    reply.diff.second &&
      reply.checks.length > 0 &&
      "The project checks ran in this repository only; `qualitylayer check task T<n> --repo <checkout>` runs a card's check in another one.",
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

const OTHERS_LISTED = 20

/** What the commands printed, as quoted data; which one failed and how stays in its own fields. */
function withQuotedOutput<T extends DeterministicVerifyReport & { note?: string }>(reply: T): T {
  const quoted = <R extends { output: string }>(row: R): R => ({
    ...row,
    output: quotedBlock(row.output),
  })
  const { others } = reply.diff
  // The verdict before the lists it was reached on.
  const verdict = { ok: reply.ok, summary: reply.summary, note: reply.note }
  return {
    ...verdict,
    ...reply,
    // The note says how many there are; a folder full of them would bury the result.
    ...(others ? { diff: { ...reply.diff, others: others.slice(0, OTHERS_LISTED) } } : {}),
    checks: reply.checks.map(quoted),
    formal: { ...reply.formal, models: reply.formal.models.map(quoted) },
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
    const { positional: why, flags } = parseArgs(rest, ["check"])
    const { check, ...unknown } = flags
    if (
      Object.keys(unknown).length > 0 ||
      check === true ||
      (first !== "keep-red" && rest.length > 0)
    )
      return err({ code: "bad_args", message: `usage: ${VERB_USAGE[first as VerifyVerb]}` })
    const left = { why: why.join(" "), ...(typeof check === "string" ? { check } : {}) }
    return withManagedRunNext(ctx, [], async (bound) =>
      withTaskExtras(
        bound,
        await withReviewShown(bound, await verifyVerbCmd(bound, first as VerifyVerb, left)),
      ),
    )
  }
  const flagArgs = first === "run" ? rest : args
  const { positional, flags } = parseArgs(flagArgs, ["base"])
  if (positional.length > 0) {
    return err({
      code: "bad_args",
      message:
        'usage: qualitylayer verify [--base <rev>] [--security] [--no-security] [--no-qlty] [--no-formal] [--no-checks] · verify judge | recheck | fix | keep-red "<why>"',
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
  fix: "qualitylayer verify fix [--task <task>] [--json]   (what the failed judgement or a red check left to fix)",
  "keep-red":
    'qualitylayer verify keep-red "<why it cannot be fixed>" [--check "<command>"] [--task <task>] [--json]   (a red project check nobody could fix here: the person\'s review opens and shows it red with the reason)',
}

/** `verify <verb> --help`: that verb's own usage; null for plain `verify --help`. */
export function verifySubUsage(sub: string | undefined): string | null {
  if (sub === "export") return documentExportUsage("verify")
  if (sub === "share") return documentShareUsage("verify")
  return VERBS.includes(sub as VerifyVerb) ? VERB_USAGE[sub as VerifyVerb] : null
}
