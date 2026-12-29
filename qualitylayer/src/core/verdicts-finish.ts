// Render recorded JSONL verdicts into a canonical `### Iteration N` block in `agents/03-verify.md`.

import { join } from "node:path"
import { verifyRecordErrors } from "#engine"
import { type Ctx, err, ok, type Result, type ValidationError } from "../ctx.ts"
import { appendToSection, verifyLogPath } from "./docs/build-log.ts"
import { agentFileOf } from "./docs/names.ts"
import { evidenceIn } from "./docs/outline.ts"
import { helperLines } from "./helpers.ts"
import { ensureVerifyLog } from "./task/reconcile.ts"
import type { Task } from "./task/store.ts"
import { ITEM_FORMS, type VerdictEntry } from "./verdicts.ts"
import { readAllVerdictEntries } from "./verdicts-read.ts"
import { markFinished, shareLines, unansweredRefusals } from "./verdicts-refused.ts"
import { readAssignment } from "./verification.ts"

export type FinishVerdictsInput = {
  assignment: string
  judge?: string
  share?: number
}

export type FinishedVerdicts = {
  file: string
  heading: string
  result: "pass" | "fail"
  verdicts: number
  errors: ValidationError[]
}

/** The first backticked command of a check line: the same check recorded again replaces itself. */
const checkCommand = (text: string): string | null => /^\s*`([^`]+)`/.exec(text)?.[1] ?? null

/**
 * The key under which a later entry replaces an earlier one, or null for a line that stands beside
 * the others: an item with one verdict (`acceptance:A1`, `dod:T1`, `scenario:1`, `done:1`), the
 * diff review's one pass, and a check of one command.
 */
function replacedBy(entry: VerdictEntry): string | null {
  if (entry.item !== "check" && entry.item !== "review") return entry.item
  if (entry.item === "review") return entry.verdict === "pass" ? "review:pass" : null
  const command = checkCommand(entry.text)
  return command === null ? null : `check:${command}`
}

/**
 * Collapse raw verdict entries into the final list for one iteration block:
 * - Singleton items (`acceptance:A1`, `dod:T1`, `scenario:1`, `done:1`), the diff review's pass and
 *   a check of one command: the latest entry wins, in the place of the first.
 * - Other `check` and `review` lines (findings, notes): each distinct `(item, verdict, text,
 *   evidence)` line is kept.
 */
function collapseVerdicts(entries: readonly VerdictEntry[]): VerdictEntry[] {
  const singletons = new Map<string, number>()
  const out: VerdictEntry[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const single = replacedBy(entry)
    if (single !== null) {
      const prev = singletons.get(single)
      if (prev !== undefined) out[prev] = entry
      else {
        singletons.set(single, out.length)
        out.push(entry)
      }
      continue
    }
    const key = `${entry.item}\0${entry.verdict}\0${entry.text}\0${entry.evidence ?? ""}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
}

function formatVerdictLine(entry: VerdictEntry): string {
  const word = entry.verdict.toUpperCase()
  const label = entry.item.includes(":") ? entry.item.replace(":", " ") : entry.item
  const needsCite =
    entry.evidence !== undefined && entry.evidence !== "" && evidenceIn(entry.text).length === 0
  const body = needsCite ? `${entry.text} — \`${entry.evidence}\`` : entry.text
  return `- [${word}] ${label}: ${body}`
}

/** Replace an existing `### <heading>` block inside `## Verification`, or append it to the section. */
function upsertIterationBlock(markdown: string, heading: string, block: string): string {
  const lines = markdown.split(/\r?\n/)
  const target = `### ${heading}`
  const start = lines.findIndex((line) => line.trim() === target)
  if (start < 0) return appendToSection(markdown, "Verification", block)
  let end = start + 1
  while (end < lines.length && !/^#{2,3}\s/.test(lines[end] ?? "")) end++
  while (end > start + 1 && (lines[end - 1] ?? "").trim() === "") end--
  const updated = [...lines.slice(0, start), ...block.split("\n"), ...lines.slice(end)]
  return `${updated.join("\n").trimEnd()}\n`
}

/**
 * Who ruled, when the judge does not say. A subagent shares its session's id, so only the round's
 * own helper reporting its progress shows that a fresh one was at work.
 */
async function judgeOf(ctx: Ctx, task: Task, iteration: number): Promise<string> {
  const reported = (await helperLines(ctx, task)).some(
    (helper) => helper.id.startsWith(`j${iteration}-`) && helper.at !== null,
  )
  return reported ? "fresh helper" : "not confirmed (no helper reported)"
}

/** The number of the round this assignment is still open for. */
async function openRound(
  ctx: Ctx,
  task: Task,
  input: FinishVerdictsInput,
): Promise<Result<number>> {
  const current = await readAssignment(ctx, task)
  if (current === null || current.id !== input.assignment) {
    return err({
      code: "bad_args",
      message:
        "that assignment was replaced by a later one (or the id is mistyped), so nothing was written under it.",
    })
  }
  if (current.result !== undefined) {
    return err({
      code: "bad_args",
      message:
        "this round is already recorded in the build log; run `qualitylayer next` for the next one",
    })
  }
  if (input.share !== undefined && (!Number.isSafeInteger(input.share) || input.share < 1)) {
    return err({ code: "bad_args", message: "--share must be a positive integer" })
  }
  return ok(current.iteration)
}

async function resolveFinishScope(
  ctx: Ctx,
  task: Task,
  input: FinishVerdictsInput,
): Promise<Result<{ iteration: number; collapsed: VerdictEntry[] }>> {
  const round = await openRound(ctx, task, input)
  if (!round.ok) return round
  const raw = await readAllVerdictEntries(ctx, task, input.assignment)
  const refusals = await unansweredRefusals(ctx, task, input.assignment, raw, {
    items: ITEM_FORMS,
    ...(input.share !== undefined ? { share: input.share } : {}),
  })
  if (refusals !== null) return refusals
  const hasShareTags = raw.some((entry) => entry.share !== undefined)
  const scoped = input.share !== undefined && hasShareTags ? shareLines(raw, input.share) : raw
  const collapsed = collapseVerdicts(scoped)
  if (collapsed.length === 0) {
    const shareNote = input.share !== undefined ? ` (share ${input.share})` : ""
    return err({
      code: "bad_args",
      message: `no verdicts recorded for assignment ${input.assignment}${shareNote}; record each item with \`qualitylayer verdict ${input.assignment} ...\` first`,
    })
  }
  return ok({ iteration: round.data, collapsed })
}

/**
 * Render the recorded JSONL verdicts for `assignment` into a canonical `### Iteration N` (or
 * `### Iteration N · share K`) block in `agents/03-verify.md`, safely under a lock, and validate.
 */
export async function finishVerdicts(
  ctx: Ctx,
  task: Task,
  input: FinishVerdictsInput,
): Promise<Result<FinishedVerdicts>> {
  const scope = await resolveFinishScope(ctx, task, input)
  if (!scope.ok) return scope
  const { iteration, collapsed } = scope.data
  const heading =
    input.share !== undefined
      ? `Iteration ${iteration} · share ${input.share}`
      : `Iteration ${iteration}`
  const named = (input.judge ?? "").replace(/\s+/g, " ").trim()
  const judge = named !== "" ? named : await judgeOf(ctx, task, iteration)
  const result: "pass" | "fail" = collapsed.some(
    (entry) => entry.verdict === "fail" || entry.verdict === "missing",
  )
    ? "fail"
    : "pass"
  const block = [
    `### ${heading}`,
    "",
    `**Assignment:** ${input.assignment}`,
    `**Judge:** ${judge}`,
    "",
    ...collapsed.map(formatVerdictLine),
    "",
    `**Result:** ${result}`,
  ].join("\n")

  await ctx.fs.mkdir(task.runtimeDir)
  const recordPath = verifyLogPath(task)
  await ctx.fs.withLock(join(task.runtimeDir, "verify-record.lock"), async () => {
    await ensureVerifyLog(ctx, task)
    const before = await ctx.fs.readFile(recordPath)
    const after = upsertIterationBlock(before, heading, block)
    await ctx.fs.atomicWrite(recordPath, after)
  })
  await markFinished(ctx, task, input)
  // What `validate` and `next` refuse the record for, so the judge hears it here, not afterwards.
  const errors = (await verifyRecordErrors(ctx, task)).filter((e) => e.severity === "error")
  return ok({
    file: agentFileOf("verify"),
    heading,
    result,
    verdicts: collapsed.length,
    errors,
  })
}
