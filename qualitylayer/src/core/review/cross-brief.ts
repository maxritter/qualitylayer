// Composing review briefs for Plan, build, verification, and panel second-round reviews.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import { reviewFocus } from "../factory-runtime/verify-stage.ts"
import { buildBase } from "../git/base.ts"
import { readBuildStart } from "../git/build-start.ts"
import { defaultVerifyBase, verifyRange } from "../git/verify-range.ts"
import { instructionsSection } from "../instructions.ts"
import { productSessionGuidance } from "../product/knowledge-prompt.ts"
import type { Task } from "../task/store.ts"
import { prepareJudgeAdmission, readAssignment } from "../verification.ts"
import { changeSection, readBuildScope } from "./cross-diff.ts"
import { existingDocuments } from "./cross-documents.ts"
import {
  type ReviewKind,
  type ReviewPoint,
  reviewFile,
  type StageReviewPoint,
} from "./cross-step.ts"
import { mockupSection, mockupShots } from "./mockup-shots.ts"
import type { PlanReviewInput } from "./plan-input.ts"

type TaskPoint = Exclude<ReviewPoint, StageReviewPoint>

const REVIEWING: Record<TaskPoint, string> = {
  plan: "the plan",
  verify: "the built change",
  build: "the first finished slices of the build",
}

const PLACE_SECTIONS: Record<ReviewKind, string> = {
  sonnet:
    "## Your place\n\nNo other vendor's agent is installed, so you are a fresh reviewer of the same family as the agent that planned this. You did not write this Plan and you have seen none of the conversation behind it: read it as someone who must build it tomorrow and would stop at its first wrong turn. Be as independent as a second vendor would be: check each claim against the code, and do not assume a decision is sound because it is stated confidently.",
  "same-family":
    "## Your place\n\nNo other maker's model is available, so you run on a model of the same family as the one that wrote this. You did not write it and you have seen none of the conversation behind it: read it as someone who must build on it tomorrow and would stop at its first wrong turn. Be as independent as another maker's model would be: check each claim against the code, and do not assume a decision is sound because it is stated confidently.",
}

async function verifyBriefSections(ctx: Ctx, task: Task, recoveryHead?: string): Promise<string[]> {
  const sections = [
    "## What this review is for\n\nThe independent review proves each Done means point on the running program, and the security review has its own record: do not repeat either. Hunt what would break: bugs, regressions, claims in the build's or the checks' record that the diff does not support, and tests that would pass without the change.",
  ]
  const head = recoveryHead ?? "HEAD"
  // With no recorded base, use Verify's merge base, never an unrelated last commit.
  const base = (await defaultVerifyBase(ctx, task.repoRoot, task)) ?? head
  const admission = recoveryHead
    ? null
    : ((await readAssignment(ctx, task)) ??
      (await prepareJudgeAdmission(ctx, task).catch(() => null)))
  const candidate = recoveryHead
    ? await verifyRange(ctx, task, recoveryHead, true)
    : admission?.source === null && admission.note
      ? await verifyRange(ctx, task, admission.head)
      : null
  if (recoveryHead) {
    sections.push(
      `Review the entire selected commit ${recoveryHead} in ${task.repoRoot}. Check it independently against the approved Plan. Earlier checks and findings are historical.`,
    )
  }
  sections.push(
    await changeSection(ctx, task, `${base}...${head}`, {
      recoveryHead,
      candidate,
    }),
  )
  const answered = reviewFile(task, "build")
  if (!recoveryHead && (await ctx.fs.exists(answered))) {
    sections.push(
      `## Already reviewed during the build\n\n\`${answered}\` holds the findings of an earlier review of the first finished slices, and the build's answer under each (Answer: Taken · … or Answer: Kept · …). ` +
        "A finding answered there is settled: do not repeat it. One with no answer is still open; report it again only if the code still has the fault. " +
        "Check that a Taken answer holds in the diff, and report what that file did not reach.",
    )
  }
  return sections
}

async function buildBriefSections(ctx: Ctx, task: Task): Promise<string[]> {
  const intro =
    "## What this review is for\n\nThe build is not finished: you read the task cards, the build log and the files of the slices that are finished so far, while the other slices are still being built. " +
    "The independent review proves each Done means point on the running program later, and the slices not built yet are not missing: do not prove Done means and do not list unbuilt work. " +
    "Hunt what would break: bugs, regressions, a slice that departs from the Plan's artifact or the cards' modules, claims in the build log that the diff does not support, and tests that would pass without the change. " +
    "The rest of the build will follow what you find, so name the file and the line."
  const base = (await readBuildStart(ctx, task))?.head ?? (await buildBase(ctx, task)) ?? "HEAD"
  const scope = await readBuildScope(ctx, task)
  const change =
    scope !== null
      ? await changeSection(ctx, task, base, { scope })
      : "## The change\n\nNo finished slice is recorded for this review: read the task cards and the build log, and say under *Not checked* that no diff was read."
  return [intro, change]
}

export async function briefFor(
  ctx: Ctx,
  task: Task,
  point: TaskPoint,
  kind?: ReviewKind,
  options: { input?: PlanReviewInput; recoveryHead?: string } = {},
): Promise<string> {
  const { input, recoveryHead } = options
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
  if (point === "plan") {
    const mockups = mockupSection(await mockupShots(ctx, task))
    if (mockups !== null) parts.push(mockups)
  } else if (point === "verify") {
    parts.push(...(await verifyBriefSections(ctx, task, recoveryHead)))
  } else {
    parts.push(...(await buildBriefSections(ctx, task)))
  }
  const instructions = await instructionsSection(ctx, task, point === "plan" ? "plan" : "verify")
  if (instructions !== null) parts.push(instructions)
  const focus = point === "verify" ? await reviewFocus(ctx, task, ["second-opinion"]) : null
  if (focus !== null) parts.push(focus)
  const product = await productSessionGuidance(ctx, { cwd: task.repoRoot, query: task.title, task })
  if (product !== null) parts.push(product)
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
  return [
    phaseText("cross-review-round") ?? "",
    `## The Plan's files\n\n${files.map((f) => `- \`${f}\``).join("\n")}`,
    findings,
    `The repository is \`${task.repoRoot}\`. Change no file.`,
  ].join("\n\n")
}
