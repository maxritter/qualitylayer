// The one text an agent gets for a task (workflow/phases/task.md): served with `task start`, and again
// when another session takes the task. After it come this task's own lines, the factory's words for the
// stages ahead and the person's instructions, each said once.

import { relative } from "node:path"
import { phaseText } from "#workflow"
import type { Ctx } from "../ctx.ts"
import { leadInstructions } from "../workflow/notice.ts"
import { fillNames } from "./docs/names.ts"
import { standardSurface } from "./factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "./factory-runtime/stage-text.ts"
import { instructionsForTask } from "./instructions.ts"
import { stageWords } from "./integrations/ticket-file.ts"
import { taskLines } from "./required-lines.ts"
import { designField } from "./share/task-design.ts"
import { stopPageName } from "./stop/names.ts"
import { finalStop, planStop, type Stop } from "./stop/stops.ts"
import { isAdopted, originalFile, originalPath } from "./task/adoption.ts"
import { originalPlanContext } from "./task/adoption-context.ts"
import { asksInAgent } from "./task/sides.ts"
import { type Task, taskDocPath } from "./task/store.ts"
import { plansNothing } from "./task/store-create-factory.ts"

/** The phase of a reply that carries this text: it holds for every step. */
export const TASK_PHASE = "task"

/** The text without the paragraphs about what this task's factory does not have. */
function without(text: string, opens: readonly string[]): string {
  return text
    .split("\n")
    .filter((line) => !opens.some((open) => line.startsWith(open)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
}

const drawn = (stop: Stop | null): boolean => stop !== null && stop.noPage !== true

async function ownLines(ctx: Ctx, task: Task): Promise<string[]> {
  const place = asksInAgent(task) ? "in this chat" : "in the App"
  const original = isAdopted(task) ? await originalFile(ctx, task) : null
  return [
    ...(original !== null
      ? [
          `The person brought their own plan: \`${relative(task.repoRoot, originalPath(task, original))}\`. The agreement says what it says, in your words; never edit it.`,
        ]
      : []),
    ...(task.type === "bugfix"
      ? ["This is a bug: see it fail first, keep that output as evidence, and fix its cause."]
      : []),
    ...(task.factory?.background
      ? []
      : [
          `The person answers ${place}. One question: \`qualitylayer question ask "<question>" "<the choice you recommend>" "<another>"\`; the next one follows after \`--and\`.`,
        ]),
    "`qualitylayer done` can take minutes: run it in the background or with your longest time limit.",
  ]
}

/**
 * The text as a reply hands it over, led by what is special about it. While the plan is written, a
 * plan or page the person brought comes with it, someone else's words quoted.
 */
export async function taskTextReply(
  ctx: Ctx,
  task: Task,
  lead: string,
): Promise<Record<string, unknown>> {
  const planned = task.stage === "plan"
  // The lines the person's instructions ask to have recorded are fixed for this task from here on.
  await taskLines(ctx, task)
  return {
    phase: TASK_PHASE,
    instructions: leadInstructions(await taskText(ctx, task), lead),
    ...(planned && isAdopted(task) ? await originalPlanContext(ctx, task) : {}),
    ...(planned ? await designField(ctx, task) : {}),
  }
}

async function taskText(ctx: Ctx, task: Task): Promise<string> {
  const [run, plan, result] = await Promise.all([
    pinnedRunOf(ctx, task),
    planStop(ctx, task),
    finalStop(ctx, task),
  ])
  // A factory of its own stages alone has no Plan, build or Verify the text could speak of.
  const steps = run === null || Object.values(run.pinnedSpec.blueprint.stages).some(standardSurface)
  const text = without(steps ? (phaseText("task") ?? "") : "", [
    ...(run !== null && plansNothing(run) ? ["Fill in `{plan_doc}`"] : []),
    ...(drawn(plan) ? [] : ["- **The plan's page**"]),
    ...(drawn(result) ? [] : ["- **The result's page**"]),
  ])
    .replaceAll("{plan_doc}", relative(task.repoRoot, taskDocPath(task, "plan")))
    .replaceAll("{implement_doc}", relative(task.repoRoot, taskDocPath(task, "implement")))
    .replaceAll("{plan_page_name}", stopPageName(plan?.id ?? "plan"))
    .replaceAll("{result_page_name}", stopPageName(result?.id ?? "verify"))
  const own = (await ownLines(ctx, task)).map((line) => `- ${line}`).join("\n")
  return [
    fillNames(text).trim(),
    `## This task\n\n${own}`,
    (await stageWords(ctx, task, run, true)).trim(),
    (await instructionsForTask(ctx)) ?? "",
  ]
    .filter((part) => part !== "")
    .join("\n\n")
}
