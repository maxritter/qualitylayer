// Composing review briefs for Plan, verification, and panel second-round reviews.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import { focusOf, reviewFocus } from "../factory-runtime/verify-stage.ts"
import { secondChangesSection } from "../git/second-code.ts"
import { defaultVerifyBase } from "../git/verify-range.ts"
import { instructionsSection } from "../instructions.ts"
import { ticketSection } from "../integrations/ticket-file.ts"
import type { Task } from "../task/store.ts"
import { changeSection } from "./cross-diff.ts"
import { existingDocuments } from "./cross-documents.ts"
import type { ReviewKind, ReviewPoint, StageReviewPoint } from "./cross-step.ts"
import { planReviewsNamed } from "./factory-planners.ts"
import { mockupSection, mockupShots } from "./mockup-shots.ts"
import type { PlanReviewInput } from "./plan-input.ts"

type TaskPoint = Exclude<ReviewPoint, StageReviewPoint>

const REVIEWING: Record<TaskPoint, string> = {
  plan: "the plan",
  verify: "the built change",
}

const PLACE_SECTIONS: Record<ReviewKind, string> = {
  sonnet:
    "## Your place\n\nNo other vendor's agent is installed, so you are a fresh reviewer of the same family as the agent that planned this. You did not write this Plan and you have seen none of the conversation behind it: read it as someone who must build it tomorrow and would stop at its first wrong turn. Be as independent as a second vendor would be: check each claim against the code, and do not assume a decision is sound because it is stated confidently.",
  "same-family":
    "## Your place\n\nNo other maker's model is available, so you run on a model of the same family as the one that wrote this. You did not write it and you have seen none of the conversation behind it: read it as someone who must build on it tomorrow and would stop at its first wrong turn. Be as independent as another maker's model would be: check each claim against the code, and do not assume a decision is sound because it is stated confidently.",
}

async function verifyBriefSections(ctx: Ctx, task: Task): Promise<string[]> {
  // With no recorded base, use Verify's merge base, never an unrelated last commit.
  const base = (await defaultVerifyBase(ctx, task.repoRoot, task)) ?? "HEAD"
  return [
    "## What this review is for\n\nThe independent review proves each Done means point on the running program, and the security review has its own record: do not repeat either. Hunt what would break: bugs, regressions, claims in the build's or the checks' record that the diff does not support, and tests that would pass without the change.",
    await changeSection(ctx, task, `${base}...HEAD`),
  ]
}

export async function briefFor(
  ctx: Ctx,
  task: Task,
  point: TaskPoint,
  kind?: ReviewKind,
  options: { input?: PlanReviewInput } = {},
): Promise<string> {
  const { input } = options
  const files = await existingDocuments(ctx, task, point, input)
  const parts = [
    phaseText("cross-review") ?? "",
    ...(kind !== undefined ? [PLACE_SECTIONS[kind]] : []),
    `## You are reviewing: ${REVIEWING[point]}`,
    `## Read these files\n\n${files.map((f) => `- \`${f}\``).join("\n")}`,
  ]
  if (input !== undefined) {
    parts.push(
      "Read the saved Plan documents listed here. Links in them resolve from their original locations in the task folder.",
    )
  }
  const ticket = await ticketSection(ctx, task)
  if (ticket !== "") parts.push(ticket)
  if (point === "plan") {
    const mockups = mockupSection(await mockupShots(ctx, task))
    if (mockups !== null) parts.push(mockups)
  } else {
    parts.push(...(await verifyBriefSections(ctx, task)))
    const second = await secondChangesSection(ctx, task)
    if (second !== null) parts.push(second)
  }
  const instructions = await instructionsSection(ctx, task, point === "plan" ? "plan" : "verify")
  if (instructions !== null) parts.push(instructions)
  // The factory's brief is about the Plan, so it holds for whoever a task names to read it instead.
  const named = point === "plan" ? await planReviewsNamed(ctx, task) : null
  const focus =
    named === null
      ? await reviewFocus(ctx, task, ["second-opinion"])
      : focusOf(named.run, named.reviews)
  if (focus !== null) parts.push(focus)
  parts.push(`The repository is \`${task.repoRoot}\`. Change no file.`)
  return parts.join("\n\n")
}

/** The second round's brief: its text, the Plan's files and the findings, quoted as data. */
export async function secondRoundBrief(
  ctx: Ctx,
  task: Task,
  findings: string,
  input?: PlanReviewInput,
): Promise<string> {
  const files = await existingDocuments(ctx, task, "plan", input)
  const ticket = await ticketSection(ctx, task)
  return [
    phaseText("cross-review-round") ?? "",
    `## The Plan's files\n\n${files.map((f) => `- \`${f}\``).join("\n")}`,
    ...(ticket === "" ? [] : [ticket]),
    findings,
    `The repository is \`${task.repoRoot}\`. Change no file.`,
  ].join("\n\n")
}
