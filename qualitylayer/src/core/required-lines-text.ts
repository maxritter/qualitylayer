// Reply and judge-section formatting for task required lines.

import type { Ctx } from "../ctx.ts"
import { FLOW_STEPS, type FlowStepId } from "./flow.ts"
import {
  claimRequiredReminders,
  type RequiredStatus,
  requiredView,
  taskLines,
} from "./required-lines.ts"
import { isProjectCheck, stepLabel } from "./required-parse.ts"
import type { Task } from "./task/store.ts"

const order = (step: FlowStepId) => FLOW_STEPS.findIndex((s) => s.id === step)
const one = (lines: unknown[], single: string, many: string) => (lines.length === 1 ? single : many)

function lineText(line: RequiredStatus, here: FlowStepId | null): string {
  const id = `${line.step} ${line.n}`
  if (isProjectCheck(line)) {
    const where =
      here === "plan"
        ? `put \`${line.run}\` on the Plan's **Project checks:** line; approving the Plan covers running it`
        : "it runs with the Project checks: `qualitylayer check all` records it. If its tool is not installed on this computer (command not found), skip the line with that reason instead of installing or fixing it"
    return `${line.n}. \`${line.run}\`: ${where}. Cannot apply: \`qualitylayer instructions skip ${id} --reason "<why>"\``
  }
  return `${line.n}. ${line.text}. Then \`qualitylayer instructions done ${id} --note "<what you did and found>"\`, or \`qualitylayer instructions skip ${id} --reason "<why it cannot apply>"\``
}

/** The once-only reminder of a step left with lines unrecorded. */
const leftText = (gone: FlowStepId, lines: RequiredStatus[], here: FlowStepId) =>
  [
    `## Record from ${stepLabel(gone)}`,
    `${stepLabel(gone)} ended with ${one(lines, "this step check", "these step checks")} unrecorded. Record ${one(lines, "it", "each")} now, with what you did or why it cannot apply. Resolve failed or unavailable checks before presenting the finished change for the person's review; ask a question when only the person can settle one. Unrun work stays unrun. This reminder comes once.`,
    ...lines.map((line) => lineText(line, here)),
  ].join("\n")

/** The command a step's lines come before: the step's last move, after which the person reads. */
const BEFORE: Partial<Record<FlowStepId, string>> = {
  plan: "qualitylayer plan draft",
  verify: "qualitylayer verify judge",
}

const openText = (here: FlowStepId, open: RequiredStatus[]) =>
  [
    `## Step checks in ${stepLabel(here)}`,
    `The person's instructions require ${one(open, "this", "these")} for this task. Do each your own way and record it before you run \`${BEFORE[here] ?? "qualitylayer next"}\`${here === "verify" ? ": the person reviews as soon as it passes" : ""}; if one cannot apply here, skip it with the reason. Keep each outcome in the instruction record; missing evidence is never a pass.`,
    ...open.map(
      (line) => `${line.step === here ? "" : `(${stepLabel(line.step)}) `}${lineText(line, here)}`,
    ),
  ].join("\n")

/**
 * The text a step's reply starts with: the earlier steps' lines left open (once per step) and this
 * step's open lines; in the Plan, the later steps' Project checks the Plan must name. Null when none.
 */
export async function requiredReply(
  ctx: Ctx,
  task: Task,
  step: FlowStepId,
): Promise<string | null> {
  if (task.stage === "chat" || task.stage === "shipped") return null
  const stored = await taskLines(ctx, task)
  if (stored.lines.length === 0) return null
  const view = await requiredView(ctx, task)
  const unrecorded = view.lines.filter(
    (line) =>
      order(line.step) < order(step) && (line.state === "not-done" || line.state === "open"),
  )
  const claimed = await claimRequiredReminders(ctx, task, stored, unrecorded)
  const parts = claimed.map((gone) =>
    leftText(
      gone,
      unrecorded.filter((line) => line.step === gone),
      step,
    ),
  )
  const open = view.lines.filter(
    (line) =>
      (line.step === step && (line.state === "open" || line.state === "waiting")) ||
      (step === "plan" && isProjectCheck(line) && line.state === "waiting"),
  )
  if (open.length > 0) parts.push(openText(step, open))
  return parts.length === 0 ? null : parts.join("\n\n")
}

/** The Independent review's section on Verify's required lines and the build session's records. */
export async function requiredJudgeSection(ctx: Ctx, task: Task): Promise<string | null> {
  // The judge may start before the reply that takes the lines: it takes them itself.
  if ((await taskLines(ctx, task)).lines.length === 0) return null
  const lines = (await requiredView(ctx, task)).lines.filter((line) => line.step === "verify")
  if (lines.length === 0) return null
  const what = (line: RequiredStatus) => {
    const name = isProjectCheck(line) ? `\`${line.run}\` (Project check)` : line.text
    const note = line.note !== undefined ? `: “${line.note}”` : ""
    return `- ${name}: ${line.state}${note}`
  }
  return [
    "## Step checks in Verify",
    "The person's instructions required these in Verify; the build session records each done with a note or skipped with a reason. They are not Done means points and take no verdict. Where the change or its evidence does not support a note or a reason, say so as a finding.",
    ...lines.map(what),
  ].join("\n")
}
