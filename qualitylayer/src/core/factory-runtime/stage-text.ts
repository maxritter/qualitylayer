// What follows the workflow's own text in a stage's brief: the factory's words for the stage (its text,
// who the agent is there, the blocks it names), read from the version pinned to the task, and, at every
// stage that ends in the person's decision, how to draw the page they read.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import type { FactoryStageDef, ResolvedFactoryRun, StageSurface } from "../../factory-contracts.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { leftOut, pageText } from "../factory/page-schema.ts"
import { stopOf, stopPageName } from "../stop/names.ts"
import type { Task } from "../task/store.ts"
import { readTaskFactoryRun } from "./pin-store.ts"
import { standardSurface } from "./stage-hold.ts"

const textOf = (run: ResolvedFactoryRun, key: string | undefined): string =>
  key === undefined ? "" : (run.pinnedTexts?.[key]?.trim() ?? "")

/** The words of the stage's worker, for the agent that works the stage. */
export function workerText(run: ResolvedFactoryRun, workerId: string | undefined): string {
  return textOf(run, workerId && run.pinnedSpec.workers[workerId]?.instructionsFile)
}

function blockLines(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const refs = [...(stage.buildBlocks ?? []), ...(stage.verifyBlocks ?? [])]
  const lines = refs.map((ref) => textOf(run, ref)).filter((text) => text !== "")
  return lines.length > 0 ? [lines.map((text) => `- ${text}`).join("\n")] : []
}

/** What a stop is for where no factory says it: a task without a run, and a gate without a prompt. */
const ASK: Partial<Record<StageSurface, string>> = {
  plan: "Review what will be built, what changes and for whom, and how it works.",
  verify: "Review what was built, what is different from the Plan and how it was proven.",
}

/** What the person reviews at a stage's stop, in the factory's own sentence; null for a stage without one. */
export function stopAsk(
  stage: Pick<FactoryStageDef, "gates" | "gateOrder" | "surface">,
): string | null {
  const gate = stopOf(stage)
  if (gate === null) return null
  return gate.prompt.trim() || (ASK[stage.surface] ?? "Review what this stage found.")
}

/** A Plan shows everything before it exists, a result what came of it; another stage tells its own case. */
const SHAPE: Partial<Record<StageSurface, string>> = { plan: "page-plan", verify: "page-result" }

/** How to draw the page of `stop`: what belongs on it at such a stage, and what its factory always wants. */
export function drawPage(
  stop: string,
  ask: string,
  {
    surface = "stage",
    always = "",
    never = [],
  }: { surface?: StageSurface; always?: string; never?: readonly string[] } = {},
): string {
  const shape = withoutNotice(phaseText(SHAPE[surface] ?? "page-stage") ?? "").trimEnd()
  const text = (phaseText("page") ?? "")
    .trimEnd()
    .replaceAll("{page}", stopPageName(stop))
    .replace("{shape}", () => shape)
    .replace("{ask}", () => ask)
  const wants =
    always &&
    `**The people here have their own template for this page.** Where it says something else than the text above, it counts: its sections, their order, for whom and in which tone. Choose the form that shows each part best, and leave out an *only if* that does not apply. A part for the proof is the empty section above.\n\n${always}`
  const spares =
    never.length > 0 &&
    `**Their template leaves these off the page:** ${never.join("; ")}. Should the person need one of them to decide, one sentence says it where it matters.`
  return [text, wants, spares].filter(Boolean).join("\n\n")
}

/** One stage's brief beside the workflow's own text: the factory's words for it, then its page. */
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
  ].filter((part) => part !== "")
  const ask = stopAsk(stage)
  return [
    ...(parts.length > 0 ? [`## ${stage.displayName} in the ${run.factoryName} factory`] : []),
    ...parts,
    ...(ask === null
      ? []
      : [
          drawPage(stage.id, ask, {
            surface: stage.surface,
            always: pageText(run, stage),
            never: leftOut(run, stage),
          }),
        ]),
  ].join("\n\n")
}

const SURFACE_OF = { plan: "plan", implement: "build", verify: "verify" } as const

/** The task's own pinned run; null for a task without a factory. */
export async function pinnedRunOf(ctx: Ctx, task: Task): Promise<ResolvedFactoryRun | null> {
  if (task.layout !== "factory-v1") return null
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run !== null && run.runId === task.factory?.runId ? run : null
}

/** What follows the workflow's text for `step`: the factory's words while its stage is at work, and the page. */
export async function stepText(ctx: Ctx, task: Task, step: string): Promise<string> {
  if (!Object.hasOwn(SURFACE_OF, step)) return ""
  const run = await pinnedRunOf(ctx, task)
  if (run === null) {
    const surface = SURFACE_OF[step as keyof typeof SURFACE_OF]
    const ask = ASK[surface]
    return ask === undefined ? "" : drawPage(step, ask, { surface })
  }
  const stage = run.executingStageId
    ? run.pinnedSpec.blueprint.stages[run.executingStageId]
    : undefined
  return stage?.surface === SURFACE_OF[step as keyof typeof SURFACE_OF]
    ? stageText(run, stage.id)
    : ""
}
