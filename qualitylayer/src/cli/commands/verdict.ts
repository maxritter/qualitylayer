// `verdict <assignment> <item> pass|fail|missing|user|note "<text>" [--evidence <file>]`: a judge
// records one check as it finishes it; the App's list fills in live. Thin parsing over core/verdicts.ts.
// `attest <item> "<what the person said>" [--evidence <file>]`: the agent records what the person
// confirmed (an "Answer in words" answer), outside the build log.

import { recordAttestation } from "../../core/attestations.ts"
import {
  assignedReview,
  finishReview,
  recordReviewLine,
} from "../../core/factory-runtime/stage-review-verdict.ts"
import { judgeRun } from "../../core/judge-run.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { isTerminal, listTasks, loadTask, type Task } from "../../core/task/store.ts"
import { finishVerdicts, recordVerdict, VERDICT_WORDS } from "../../core/verdicts.ts"
import { NEGATIVE } from "../../core/verdicts-refused.ts"
import { readAssignment } from "../../core/verification.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

/**
 * Resolve the task for a verdict command that carries an assignment UUID.
 * When `--task` / `QUALITYLAYER_TASK` is not explicitly set, scan open tasks in the repository to
 * find the task owning that exact assignment UUID before falling back to `requireTask`, so
 * subagents in shared checkouts never resolve a sibling task and hit a false "you were replaced".
 */
async function requireTaskForAssignment(ctx: Ctx, assignment: string): Promise<Result<Task>> {
  if (!ctx.env.get("QUALITYLAYER_TASK")?.trim()) {
    const repo = await resolveBoundRepo(ctx)
    if (repo.ok) {
      const open = (await listTasks(ctx, repo.data)).filter((row) => !isTerminal(row.stage))
      for (const row of open) {
        const candidate = await loadTask(ctx, repo.data, row.slug)
        if (candidate === null) continue
        const current = await readAssignment(ctx, candidate)
        if (current?.id === assignment || (await assignedReview(ctx, candidate, assignment)))
          return ok(candidate)
      }
    }
  }
  return requireTask(ctx)
}

const USAGE =
  'usage: qualitylayer verdict <assignment> <item> pass|fail|missing|user|note "<text>" [--evidence <file>] [--run <id> --mode scripted|real-session] [--share <n>] | qualitylayer verdict finish <assignment> [--judge "<label>"] [--share <n>]'

const RUN_USAGE =
  "usage: qualitylayer verdict run <assignment> [--name <file>] [--timeout <seconds>] -- <program> [args…]"

const FINISH_USAGE =
  'usage: qualitylayer verdict finish <assignment> [--judge "<label>"] [--share <n>]'

async function finishCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args.slice(1), ["judge", "share"])
  const [assignment] = positional
  if (assignment === undefined || positional.length > 1)
    return err({ code: "bad_args", message: FINISH_USAGE })
  const task = await requireTaskForAssignment(ctx, assignment)
  if (!task.ok) return task
  const stageReview = await assignedReview(ctx, task.data, assignment)
  if (stageReview !== null)
    return finishReview(
      ctx,
      task.data,
      stageReview,
      typeof flags.judge === "string" ? flags.judge : undefined,
    )
  return finishVerdicts(ctx, task.data, {
    assignment,
    ...(typeof flags.judge === "string" ? { judge: flags.judge } : {}),
    ...(typeof flags.share === "string" ? { share: Number(flags.share) } : {}),
  })
}

/**
 * `verdict run <assignment> -- <program> [args…]`: run one project command in the judge's tree with
 * its lease's environment and keep the output under evidence/, to cite in the verdict.
 */
async function runCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const dash = args.indexOf("--")
  if (dash < 0) return err({ code: "bad_args", message: RUN_USAGE })
  const { positional, flags } = parseArgs(args.slice(1, dash), ["name", "timeout"])
  const [assignment] = positional
  if (assignment === undefined || positional.length > 1)
    return err({ code: "bad_args", message: RUN_USAGE })
  const task = await requireTaskForAssignment(ctx, assignment)
  if (!task.ok) return task
  return judgeRun(ctx, task.data, {
    assignment,
    argv: args.slice(dash + 1),
    ...(typeof flags.name === "string" ? { name: flags.name } : {}),
    ...(typeof flags.timeout === "string" ? { seconds: Number(flags.timeout) } : {}),
  })
}

type VerdictLine = {
  assignment: string
  item: string
  verdict: string
  text: string
  flags: Record<string, string | true>
}

function parseVerdictLine(args: string[]): Result<VerdictLine> {
  const { positional, flags } = parseArgs(args, ["evidence", "run", "mode", "share"])
  const [assignment, ...rest] = positional
  // The item may be one word (`scenario:2`, `review`) or two (`scenario 2`); the verdict word ends it.
  const known = rest.findIndex(
    (word, i) => i > 0 && (VERDICT_WORDS as readonly string[]).includes(word.toLowerCase()),
  )
  // A line that says something fails is read even when it is written wrong, so that its refusal is kept.
  const at = known > 0 ? known : rest.findIndex((word) => NEGATIVE.test(word))
  if (assignment === undefined || at < 0) return err({ code: "bad_args", message: USAGE })
  const text = rest
    .slice(at + 1)
    .join(" ")
    .trim()
  return ok({ assignment, item: rest.slice(0, at).join(" "), verdict: rest[at] ?? "", text, flags })
}

async function recordLineCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = parseVerdictLine(args)
  if (!parsed.ok) return parsed
  const { assignment, item, verdict, text, flags } = parsed.data
  const task = await requireTaskForAssignment(ctx, assignment)
  if (!task.ok) return task
  // A review a factory's stage handed out records its lines on that stage.
  const stageReview = await assignedReview(ctx, task.data, assignment)
  if (stageReview !== null)
    return recordReviewLine(ctx, task.data, stageReview, { item, verdict, text })
  const recorded = await recordVerdict(ctx, task.data, {
    assignment,
    item,
    verdict,
    text,
    ...(typeof flags.evidence === "string" ? { evidence: flags.evidence } : {}),
    ...(flags.run === undefined ? {} : { run: String(flags.run) }),
    ...(flags.mode === undefined ? {} : { mode: String(flags.mode) }),
    ...(typeof flags.share === "string" ? { share: Number(flags.share) } : {}),
  })
  return recorded.ok ? ok({ recorded: true, ...recorded.data }) : recorded
}

export async function verdictCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "run") return runCmd(ctx, args)
  if (args[0] === "finish") return finishCmd(ctx, args)
  return recordLineCmd(ctx, args)
}

export async function attestCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["evidence"])
  const usage = 'usage: qualitylayer attest <item> "<what the person said>" [--evidence <file>]'
  // `attest done 8 "<words>"`: the item is the words before the last argument.
  const text = positional.length >= 2 ? (positional[positional.length - 1] ?? "") : ""
  const item = positional.slice(0, -1).join(" ")
  if (item === "" || text.trim() === "") return err({ code: "bad_args", message: usage })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  return recordAttestation(ctx, task.data, {
    item,
    text,
    by: "agent",
    ...(typeof flags.evidence === "string" ? { evidence: flags.evidence } : {}),
  })
}
