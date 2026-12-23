// What a factory adds to a stage's brief: the stage's own text, who the agent is there, the blocks
// it names and the sections its page asks for. All of it is read from the version pinned to the task,
// and it follows the workflow's own text; it never replaces it.

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryStageDef,
  PlanSectionEdit,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { pageText } from "../factory/page-schema.ts"
import { resolvePlanLayout } from "../factory/plan-sections.ts"
import type { Task } from "../task/store.ts"
import { readTaskFactoryRun } from "./pin-store.ts"
import { standardSurface } from "./stage-hold.ts"

const textOf = (run: ResolvedFactoryRun, key: string | undefined): string =>
  key === undefined ? "" : (run.pinnedTexts?.[key]?.trim() ?? "")

/** The words of the stage's worker, for the agent that works the stage. */
export function workerText(run: ResolvedFactoryRun, workerId: string | undefined): string {
  return textOf(run, workerId && run.pinnedSpec.workers[workerId]?.instructionsFile)
}

/** One line per section the factory adds or leaves out, and a component section's own prompt. */
function sectionLines(run: ResolvedFactoryRun, edits: readonly PlanSectionEdit[]): string[] {
  const titles = new Map(
    resolvePlanLayout({
      taskType: "feature",
      edits,
      verifyProvesAcceptance: true,
    }).orderedSlots.map((slot) => [slot.component ?? slot.id, slot.title]),
  )
  const lines = edits.flatMap((edit) => {
    if (edit.op === "add") return [`- **${edit.title}:** ${edit.hint ?? "fill it for this task."}`]
    if (edit.op === "omit") return [`- Leave out **${titles.get(edit.target) ?? edit.target}**.`]
    return []
  })
  const prompts = edits.flatMap((edit) =>
    edit.op === "component"
      ? [`### ${titles.get(edit.component) ?? edit.component}\n\n${textOf(run, edit.component)}`]
      : [],
  )
  return [
    ...(lines.length > 0 ? [`The Plan's sections in this factory:\n\n${lines.join("\n")}`] : []),
    ...prompts,
  ]
}

function blockLines(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const refs = [...(stage.buildBlocks ?? []), ...(stage.verifyBlocks ?? [])]
  const lines = refs.map((ref) => textOf(run, ref)).filter((text) => text !== "")
  return lines.length > 0 ? [lines.map((text) => `- ${text}`).join("\n")] : []
}

/** The factory's own words for one stage, as a section of its brief; empty when it adds none. */
export function stageText(run: ResolvedFactoryRun, stageId: string): string {
  const stage = run.pinnedSpec.blueprint.stages[stageId]
  if (!stage) return ""
  // A stage of the factory's own goes on in the session of the one before: its worker was told once.
  const told = !standardSurface(stage) && run.attempts.at(-2)?.workerId === stage.worker
  const parts = [
    stage.promptInline?.trim() || textOf(run, stage.promptFile),
    textOf(run, stage.component),
    told ? "" : workerText(run, stage.worker),
    ...blockLines(run, stage),
    ...(stage.page !== undefined
      ? [pageText(run, stage)]
      : stage.surface === "plan"
        ? sectionLines(run, stage.planSections ?? [])
        : []),
  ].filter((part) => part !== "")
  return parts.length === 0
    ? ""
    : [`## ${stage.displayName} in the ${run.factoryName} factory`, ...parts].join("\n\n")
}

const SURFACE_OF = { plan: "plan", implement: "build", verify: "verify" } as const

/** The task's own pinned run; null for a task without a factory. */
export async function pinnedRunOf(ctx: Ctx, task: Task): Promise<ResolvedFactoryRun | null> {
  if (task.layout !== "factory-v1") return null
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run !== null && run.runId === task.factory?.runId ? run : null
}

/** What the factory adds to Standard's text for `step`, while its stage for that step is at work. */
export async function stepText(ctx: Ctx, task: Task, step: string): Promise<string> {
  if (!Object.hasOwn(SURFACE_OF, step)) return ""
  const run = await pinnedRunOf(ctx, task)
  const stage = run?.executingStageId
    ? run.pinnedSpec.blueprint.stages[run.executingStageId]
    : undefined
  return run && stage?.surface === SURFACE_OF[step as keyof typeof SURFACE_OF]
    ? stageText(run, stage.id)
    : ""
}
