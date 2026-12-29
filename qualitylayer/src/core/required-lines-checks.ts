// Check-state inspection, Plan check validation and Known limits for task required lines.

import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { type CheckRecord, readCheckRecords } from "./checks.ts"
import type { Limit } from "./limits-text.ts"
import { type RequiredState, readStoredRequiredLines, requiredView } from "./required-lines.ts"
import { isProjectCheck, stepLabel } from "./required-parse.ts"
import { requiredLinesPath } from "./required-skips.ts"
import type { Task } from "./task/store.ts"

export function validateRequiredLineNote(input: {
  step: string
  n: number
  state: "done" | "skipped"
  note: string
}): Result<string> {
  const note = input.note.replace(/\s+/g, " ").trim()
  if (note === "") {
    const [verb, flag] = input.state === "done" ? ["done", "--note"] : ["skip", "--reason"]
    return err({
      code: "bad_args",
      message: `say what happened: qualitylayer instructions ${verb} ${input.step} ${input.n} ${flag} "<one sentence>"`,
    })
  }
  if (note.length > 280)
    return err({ code: "bad_args", message: "keep it to 280 characters: one sentence" })
  return ok(note)
}

/** What a check record says of its command, in the words the pages show. */
function checkNote(record: CheckRecord): string {
  if (!record.ran) return "not run: changed after the Plan's approval"
  if (record.notRun !== undefined) return `did none of its work: ${record.notRun}`
  if (record.timedOut) return "timed out"
  if (record.exit === 127) return "not installed on this computer (exit 127, command not found)"
  return `exit ${record.exit ?? "none"}`
}

/** The last Project-check record of each command, as `check all` wrote it. */
export async function checkStatesOf(
  ctx: Ctx,
  task: Task,
): Promise<Map<string, { passed: boolean; note: string }>> {
  const out = new Map<string, { passed: boolean; note: string }>()
  // The revision it ran on: a pass recorded before later commits says so.
  for (const record of (await readCheckRecords(ctx, task)).filter((r) => r.scope === "all"))
    out.set(record.command, {
      passed: record.ran && record.exit === 0 && record.notRun === undefined,
      note: `${checkNote(record)} at ${record.revision.slice(0, 7)}`,
    })
  return out
}

/**
 * What the final approval's *Known limits* adds for the lines: each one skipped, not done or
 * failed, and in Verify each line still open, so the person sees it before approving.
 */
export async function requiredLimits(ctx: Ctx, task: Task): Promise<Limit[]> {
  if (!(await ctx.fs.exists(requiredLinesPath(task)))) return []
  const view = await requiredView(ctx, task)
  const at = (await readStoredRequiredLines(ctx, task))?.taken ?? 0
  const atReview = task.stage === "verify" || task.stage === "shipped"
  const word: Partial<Record<RequiredState, string>> = {
    skipped: "skipped",
    "not-done": "not done",
    failed: "failed",
    ...(atReview ? { open: "not recorded yet", waiting: "not run" } : {}),
  }
  return view.lines.flatMap((line) => {
    const how = word[line.state]
    if (how === undefined) return []
    const what = line.run !== undefined && isProjectCheck(line) ? `\`${line.run}\`` : line.text
    const why = line.note !== undefined ? `: ${line.note}` : ""
    return [
      {
        for: null,
        text: `Step check ${how} (${stepLabel(line.step)}): ${what}${why}`,
        at,
      },
    ]
  })
}
