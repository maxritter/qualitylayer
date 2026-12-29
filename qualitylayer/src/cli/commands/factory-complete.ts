// `factory complete --attempt <id> [--output <file>] [--not-run "<why>"]`: ends a factory's own stage. Thin over
// core/factory-runtime/stage-complete.ts; the reply is the stage's result and what comes next.

import { resolve } from "node:path"
import { backgroundEnd } from "../../core/factory-runtime/background.ts"
import { foundBlock } from "../../core/factory-runtime/found-block.ts"
import { ownStagePayload } from "../../core/factory-runtime/stage-compass.ts"
import { type CompletedStage, completeStage } from "../../core/factory-runtime/stage-complete.ts"
import { stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../../core/factory-runtime/stage-text.ts"
import { compass } from "../../core/next/compass.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type ComponentCheckRecord, isSwitchedOff } from "../../factory-contracts.ts"
import { requireTask } from "./shared.ts"
import { showStop } from "./stop-shown.ts"

/** A stage's output is a record to read, not a log. */
const OUTPUT_MAX = 20_000

const WORD: Record<ComponentCheckRecord["outcome"], string> = {
  passed: "passed",
  failed: "failed",
  "not-needed": "not needed",
  unavailable: "not run",
  unverified: "not run",
}

/** What passed with findings still says so: nobody may read "passed" as "nothing found". */
function heldNothing(records: readonly ComponentCheckRecord[]): string {
  const count = records
    .filter(({ outcome }) => outcome === "passed")
    .reduce((sum, { findings }) => sum + findings.length, 0)
  if (count === 0) return ""
  return count === 1
    ? "1 finding does not block: fix it or name it in the result."
    : `${count} findings do not block: fix them or name them in the result.`
}

/** `Pre-PR Checks: 2 passed, 1 not run.`, with one line per result that is not a pass. */
function resultLine({ stage, records, page = "" }: CompletedStage): string {
  if (records.length === 0)
    return [`${stage.displayName} is complete.`, page].filter(Boolean).join(" ")
  const counts = new Map<string, number>()
  for (const record of records) {
    const word = isSwitchedOff(record) ? "not run" : WORD[record.outcome]
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const open = records.filter((r) => r.outcome === "unavailable" || r.outcome === "unverified")
  return [
    `${stage.displayName}: ${[...counts].map(([word, n]) => `${n} ${word}`).join(", ")}.`,
    heldNothing(records),
    foundBlock(open),
    page,
  ]
    .filter(Boolean)
    .join("\n")
}

/** The task as the stage left it: its own next stage with that stage's text, or the Standard step. */
export async function nextReply(ctx: Ctx, task: Task, lead: string): Promise<Result<unknown>> {
  const now = await requireTask(ctx)
  const own = await ownStagePayload(ctx, now.ok ? now.data : task, `${lead}\n\n`.trim())
  if (own !== null) return ok(own)
  const next = await compass(ctx)
  return next.ok ? ok({ ...next.data, message: `${lead}\n\n${next.data.message}` }) : next
}

/** What the stage produced, as the agent wrote it; null when there is nothing to read. */
async function readOutput(ctx: Ctx, file: string): Promise<string | null> {
  const text = await ctx.fs.readFile(resolve(ctx.env.cwd(), file)).catch(() => "")
  return text.trim().slice(0, OUTPUT_MAX) || null
}

/** Where the person reads the stage when it now waits for them, its page opened; empty otherwise. */
async function shownWords(ctx: Ctx, stage: string): Promise<string> {
  const now = await requireTask(ctx)
  const hold = now.ok ? stageGateHold(await pinnedRunOf(ctx, now.data)) : null
  return now.ok && hold !== null && hold.gate.kind !== "publish"
    ? (await showStop(ctx, now.data, `read ${stage}`)).words
    : ""
}

export async function completeAttempt(
  ctx: Ctx,
  given: { attemptId?: string; notRun?: string; outputFile?: string },
): Promise<Result<unknown>> {
  if (given.notRun !== undefined && given.notRun.trim() === "")
    return err({ code: "bad_args", message: 'Say why the check could not run: --not-run "<why>".' })
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const { attemptId, notRun, outputFile } = given
  const output = outputFile === undefined ? "" : await readOutput(ctx, outputFile)
  if (output === null)
    return err({ code: "bad_args", message: `Nothing to read in ${outputFile || "--output"}.` })
  const done = await completeStage(ctx, found.data, { attemptId, notRun, output })
  if (!done.ok) return done
  return completedReply(ctx, found.data, done.data)
}

async function completedReply(
  ctx: Ctx,
  task: Task,
  done: CompletedStage,
): Promise<Result<unknown>> {
  const { pinnedSpec, status } = done.run
  if (pinnedSpec.background && status === "completed")
    return ok(await backgroundEnd(task, resultLine(done)))
  const shown = await shownWords(ctx, done.stage.displayName)
  return nextReply(ctx, task, [resultLine(done), shown].filter(Boolean).join(" "))
}
