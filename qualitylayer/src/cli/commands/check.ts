// `check slice <n>` · `check task T<n>` · `check all`: run the commands the approved Plan names
// and record them. `check step A<n> [-- <program> <args…>]`: run a Done means step on the built tree and
// record it, so `build done` knows it ran green. `check steps`: every card and step whose pass is
// missing or older than the code. Thin parsing over core/checks.ts and core/next/steps.ts.

import { chatWorkflowRefusal } from "../../core/chat/task.ts"
import { runCheck, startCheck } from "../../core/checks.ts"
import { runBaseCheck } from "../../core/checks-base.ts"
import { ciParityWarning } from "../../core/ci-parity.ts"
import { runCheckSteps } from "../../core/next/check-steps.ts"
import { runStep } from "../../core/next/steps.ts"
import { selectedReviewCandidate } from "../../core/review-candidate.ts"
import { isOneStepType } from "../../core/task/kinds.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { type CheckArgs, parseCheckArgs } from "./check-args.ts"
import { requireTask } from "./shared.ts"

const USAGE =
  "usage: qualitylayer check slice <n> | task T<n> [--repo <approved checkout>] | step A<n> [A<n> …] [-- <program> <args…>] | steps [T<n>|A<n> …] | all [--background] | all --base\n" +
  "`step A<n> -- <program> <args…>` runs that command on the built tree and records its exit code and output under records/: each argument reaches the program as given (`-- bun test tests/cli.test.ts`, `-- bash -c '<script>'`); one argument alone runs as a shell line (`-- 'bun test && bun run lint'`). Without `--` it runs the command the step ran last, or the backticked one on its *Proof order* line; the Plan's Action is prose and never runs. Several steps named together are proven by that one run.\n" +
  "`steps` proves every card and step whose pass is missing or older than the code, each with the command it ran last (a step that never ran, with the one on its *Proof order* line); `steps T2 A3 A5` only those, for a fix that touches nothing else. A few run at once. What passed stays recorded, so a call that was cut off goes on where it stopped.\n" +
  "`all --base` runs the same project checks on a copy of the task's base commit and excuses only the failing tests that also fail there.\n" +
  "Checks have a 15-minute limit. Set QUALITYLAYER_CHECK_TIMEOUT_MS to an explicit budget in milliseconds (up to 2 hours) for a slower approved command. A command that ended counts by its own exit code; a program it left running is stopped and named."

type LoadedTask = Awaited<ReturnType<typeof requireTask>> extends Result<infer T> ? T : never

async function runScopedCheck(
  ctx: Ctx,
  task: LoadedTask,
  parsed: CheckArgs,
): Promise<Result<unknown>> {
  const { scope, background, onBase, worker, repository } = parsed
  if (onBase) return runBaseCheck(ctx, task)
  // The worker loads the task in its recorded checkout, then applies the same candidate binding.
  if (background) return startCheck(ctx, task, scope)
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  const checkedTask = candidate ? { ...task, repoRoot: candidate.choice.checkout } : task
  const result = await runCheck(ctx, checkedTask, scope, undefined, { checkId: worker, repository })
  if (result.ok && scope.kind === "all" && result.data.passed) {
    const warning = await ciParityWarning(ctx, checkedTask, undefined, true)
    if (warning !== null) return { ...result, data: { ...result.data, warnings: [warning] } }
  }
  return result
}

async function resolveCheckTask(ctx: Ctx): Promise<Result<LoadedTask>> {
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (isOneStepType(task.data.type)) return chatWorkflowRefusal(task.data.type)
  const stage = task.data.stage
  // A shipped task's fix is checked again before the person pushes it to the open pull request.
  if (stage !== "implement" && stage !== "verify" && stage !== "shipped") {
    return err({
      code: "bad_args",
      message: `checks run once the Plan is approved; ${task.data.slug} is in ${stage}`,
    })
  }
  return task
}

/** The task whose Done means steps can run now: they need the built tree. */
async function builtTask(ctx: Ctx): Promise<Result<LoadedTask>> {
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (isOneStepType(task.data.type)) return chatWorkflowRefusal(task.data.type)
  if (task.data.stage !== "implement" && task.data.stage !== "verify")
    return err({
      code: "bad_args",
      message: `a Done means step runs on the built tree; ${task.data.slug} is in ${task.data.stage}`,
    })
  return task
}

/** `check step A<n> [A<n> …] [-- <command>]`: one run on the built tree, recorded for each step. */
async function stepCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const dash = args.indexOf("--")
  const ids = dash === -1 ? args : args.slice(0, dash)
  // The words after `--` as the shell handed them over: an argv, never joined back unquoted.
  const command = dash === -1 ? null : args.slice(dash + 1)
  if (
    ids.length === 0 ||
    !ids.every((id) => /^A\d+$/i.test(id)) ||
    command?.every((word) => word.trim() === "")
  )
    return err({ code: "bad_args", message: USAGE })
  const task = await builtTask(ctx)
  if (!task.ok) return task
  return runStep(
    ctx,
    task.data,
    ids.map((id) => id.toUpperCase()),
    command,
  )
}

/** `check steps [T<n>|A<n> …]`: every card and step whose pass is missing or older than the code, or those named. */
async function stepsCmd(ctx: Ctx, names: string[]): Promise<Result<unknown>> {
  if (!names.every((name) => /^[AT]\d+$/i.test(name)))
    return err({ code: "bad_args", message: USAGE })
  const task = await builtTask(ctx)
  if (!task.ok) return task
  return runCheckSteps(
    ctx,
    task.data,
    names.map((name) => name.toUpperCase()),
  )
}

export async function checkCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "step") return stepCmd(ctx, args.slice(1))
  if (args[0] === "steps") return stepsCmd(ctx, args.slice(1))
  const parsed = parseCheckArgs(args)
  // The base run has no background worker: it waits for the check lock and runs in the foreground.
  if (parsed === null || (parsed.onBase && parsed.background))
    return err({
      code: "bad_args",
      message:
        parsed === null
          ? USAGE
          : "`check all --base` runs in the foreground only: run it without --background and wait for it.",
    })
  const task = await resolveCheckTask(ctx)
  if (!task.ok) return task
  return runScopedCheck(ctx, task.data, parsed)
}
